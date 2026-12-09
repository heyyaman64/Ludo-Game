import crypto from 'node:crypto';
import {
  GiftStickerEvent,
  MAX_PLAYER_LIVES,
  PLAYER_COLORS,
  PlayerColor,
  RoomActionResponse,
  RoomSettings,
  STICKER_CATALOG,
  StickerId,
  createInitialTokens,
  resolveBoardFormat,
} from '@ludo/shared';
import {
  EngineCallbacks,
  RECONNECT_GRACE_MS,
  ServerPlayer,
  ServerRoom,
  advanceTurn,
  appendLog,
  clearRoomTimers,
  clearTurnTimers,
  createLog,
  executeMove,
  executeRoll,
  finalizeGameIfDone,
  generateRoomCode,
  pickAvailableColor,
  sanitizePlayerName,
  scheduleTurnTimer,
  startGameInRoom,
  toPublicRoomState,
} from './gameEngine.js';

export interface RoomManagerEvents extends Omit<EngineCallbacks, 'onPlayerAutoExited'> {
  onPlayerKicked: (socketId: string, reason: string) => void;
  onPlayerAutoExited?: (socketId: string, reason: string) => void;
  onRoomClosed: (roomCode: string, reason: string) => void;
}

export class RoomManager {
  private rooms = new Map<string, ServerRoom>();
  private socketToSeat = new Map<string, { roomCode: string; playerId: string }>();
  private roomLastActiveAt = new Map<string, number>();
  private idleSweepTimer: NodeJS.Timeout | null = null;
  private callbacks: RoomManagerEvents;
  private engineCallbacks: EngineCallbacks;

  constructor(callbacks: RoomManagerEvents) {
    this.callbacks = callbacks;
    this.engineCallbacks = {
      onStateChanged: (room) => {
        this.roomLastActiveAt.set(room.code, Date.now());
        this.callbacks.onStateChanged(room);
      },
      onDiceRolled: (room, payload) => {
        this.roomLastActiveAt.set(room.code, Date.now());
        this.callbacks.onDiceRolled(room, payload);
      },
      onTokenMoved: (room, event) => {
        this.roomLastActiveAt.set(room.code, Date.now());
        this.callbacks.onTokenMoved(room, event);
      },
      onPlayerAutoExited: (room, exitedPlayer, reason) => {
        if (exitedPlayer.socketId) {
          this.socketToSeat.delete(exitedPlayer.socketId);
          this.callbacks.onPlayerAutoExited?.(exitedPlayer.socketId, reason);
        }
        if (room.players.length === 0) {
          this.destroyRoom(room.code, 'Room closed because all players exited.');
        } else if (!room.players.some((p) => p.connected)) {
          this.scheduleEmptyRoomCleanup(room);
        }
      },
    };

    // Sweep stale idle rooms every 15 minutes (4-hour idle TTL) to prevent memory leaks
    this.idleSweepTimer = setInterval(() => {
      const cutoff = Date.now() - 4 * 60 * 60 * 1000;
      for (const [code, lastAt] of this.roomLastActiveAt.entries()) {
        if (lastAt < cutoff) {
          this.destroyRoom(code, 'Room closed due to extended inactivity.');
        }
      }
    }, 15 * 60 * 1000);
    this.idleSweepTimer.unref();
  }

  getRoom(code: string): ServerRoom | undefined {
    return this.rooms.get(code.toUpperCase());
  }

  getSeat(socketId: string): { room: ServerRoom; player: ServerPlayer } | null {
    const seat = this.socketToSeat.get(socketId);
    if (!seat) return null;
    const room = this.rooms.get(seat.roomCode);
    if (!room) {
      this.socketToSeat.delete(socketId);
      return null;
    }
    const player = room.players.find((p) => p.id === seat.playerId);
    if (!player) {
      this.socketToSeat.delete(socketId);
      return null;
    }
    return { room, player };
  }

  getRoomCount(): number {
    return this.rooms.size;
  }

  createRoom(
    socketId: string,
    rawName: string,
    playerToken: string
  ): RoomActionResponse {
    const name = sanitizePlayerName(rawName);
    if (name.length < 1) {
      return { ok: false, error: 'Please enter a display name (1–20 characters).' };
    }
    if (!playerToken || playerToken.length < 8) {
      return { ok: false, error: 'Invalid session token.' };
    }

    this.leaveRoom(socketId);

    const code = generateRoomCode(new Set(this.rooms.keys()));
    const hostPlayer: ServerPlayer = {
      id: crypto.randomUUID(),
      name,
      color: 'red',
      armIndex: 0,
      isHost: true,
      connected: true,
      disconnectedAt: null,
      micOn: false,
      lives: MAX_PLAYER_LIVES,
      rank: null,
      tokens: createInitialTokens('red'),
      socketId,
      playerToken,
    };

    const room: ServerRoom = {
      code,
      phase: 'lobby',
      boardFormat: '6p',
      settings: {
        maxPlayers: 6,
        bonusTurnOnCaptureOrHome: true,
        turnTimerSeconds: 30,
      },
      players: [hostPlayer],
      currentTurnPlayerId: null,
      turnPhase: 'awaiting_roll',
      diceValue: null,
      turnExpiresAt: null,
      consecutiveSixes: 0,
      validMoves: [],
      winners: [],
      logs: [createLog('system', `${name} created room ${code}.`, 'red')],
      lastMove: null,
      seq: 1,
      turnTimerHandle: null,
      resolvingTimerHandle: null,
      disconnectTimers: new Map(),
      emptyRoomTimerHandle: null,
    };

    this.rooms.set(code, room);
    this.roomLastActiveAt.set(code, Date.now());
    this.socketToSeat.set(socketId, { roomCode: code, playerId: hostPlayer.id });

    return {
      ok: true,
      code,
      playerId: hostPlayer.id,
      room: toPublicRoomState(room),
    };
  }

  joinRoom(
    socketId: string,
    rawCode: string,
    rawName: string,
    playerToken: string
  ): RoomActionResponse {
    const code = rawCode.trim().toUpperCase();
    if (!/^[A-Z0-9]{5}$/.test(code)) {
      return { ok: false, error: 'Room code must be 5 letters or numbers.' };
    }

    const room = this.rooms.get(code);
    if (!room) {
      return { ok: false, error: `Room "${code}" not found. Check the code and try again.` };
    }

    // Check if player is reconnecting using their persistent playerToken
    if (playerToken) {
      const existing = room.players.find(
        (p) => p.playerToken && p.playerToken === playerToken
      );
      if (existing) {
        // Leave any previous room seat on this socket if different
        const currentSeat = this.socketToSeat.get(socketId);
        if (currentSeat && (currentSeat.roomCode !== code || currentSeat.playerId !== existing.id)) {
          this.leaveRoom(socketId);
        }

        const dcTimer = room.disconnectTimers.get(existing.id);
        if (dcTimer) {
          clearTimeout(dcTimer);
          room.disconnectTimers.delete(existing.id);
        }
        if (room.emptyRoomTimerHandle) {
          clearTimeout(room.emptyRoomTimerHandle);
          room.emptyRoomTimerHandle = null;
        }

        // If another old socket was still mapped to this player, clean it
        if (existing.socketId && existing.socketId !== socketId) {
          this.socketToSeat.delete(existing.socketId);
        }

        existing.socketId = socketId;
        existing.connected = true;
        existing.disconnectedAt = null;
        this.socketToSeat.set(socketId, { roomCode: code, playerId: existing.id });

        appendLog(room, createLog('system', `${existing.name} reconnected.`, existing.color));

        // Restore normal turn timer if it is currently their turn
        if (
          room.phase === 'playing' &&
          room.currentTurnPlayerId === existing.id &&
          room.turnPhase !== 'resolving'
        ) {
          scheduleTurnTimer(room, this.engineCallbacks);
        }

        room.seq++;
        this.callbacks.onStateChanged(room);

        return {
          ok: true,
          code,
          playerId: existing.id,
          room: toPublicRoomState(room),
        };
      }
    }

    const name = sanitizePlayerName(rawName);
    if (name.length < 1) {
      return { ok: false, error: 'Please enter a display name (1–20 characters).' };
    }

    if (room.phase !== 'lobby') {
      return {
        ok: false,
        error: 'This game has already started. Only disconnected players can rejoin.',
      };
    }

    if (room.players.length >= room.settings.maxPlayers) {
      return {
        ok: false,
        error: `Room ${code} is full (${room.players.length}/${room.settings.maxPlayers} players).`,
      };
    }

    const duplicate = room.players.some(
      (p) => p.name.toLowerCase() === name.toLowerCase()
    );
    if (duplicate) {
      return {
        ok: false,
        error: `The name "${name}" is already taken in this room. Pick another name.`,
      };
    }

    const color = pickAvailableColor(room);
    if (!color) {
      return { ok: false, error: 'No colors available in this room.' };
    }

    this.leaveRoom(socketId);

    const newPlayer: ServerPlayer = {
      id: crypto.randomUUID(),
      name,
      color,
      armIndex: room.players.length,
      isHost: false,
      connected: true,
      disconnectedAt: null,
      micOn: false,
      lives: MAX_PLAYER_LIVES,
      rank: null,
      tokens: createInitialTokens(color),
      socketId,
      playerToken,
    };

    room.players.push(newPlayer);
    this.socketToSeat.set(socketId, { roomCode: code, playerId: newPlayer.id });

    appendLog(room, createLog('system', `${name} joined the room.`, color));
    room.seq++;
    this.callbacks.onStateChanged(room);

    return {
      ok: true,
      code,
      playerId: newPlayer.id,
      room: toPublicRoomState(room),
    };
  }

  selectColor(socketId: string, color: PlayerColor): { ok: boolean; error?: string } {
    const seat = this.getSeat(socketId);
    if (!seat) return { ok: false, error: 'Not in a room.' };
    const { room, player } = seat;

    if (room.phase !== 'lobby') {
      return { ok: false, error: 'Colors cannot be changed after the game starts.' };
    }
    if (!PLAYER_COLORS.includes(color)) {
      return { ok: false, error: 'Invalid color.' };
    }
    if (player.color === color) return { ok: true };

    const takenBy = room.players.find((p) => p.id !== player.id && p.color === color);
    if (takenBy) {
      return { ok: false, error: `${color} is already chosen by ${takenBy.name}.` };
    }

    player.color = color;
    player.tokens = createInitialTokens(color);
    room.seq++;
    this.callbacks.onStateChanged(room);
    return { ok: true };
  }

  updateSettings(
    socketId: string,
    patch: Partial<RoomSettings>
  ): { ok: boolean; error?: string } {
    const seat = this.getSeat(socketId);
    if (!seat) return { ok: false, error: 'Not in a room.' };
    const { room, player } = seat;

    if (!player.isHost) {
      return { ok: false, error: 'Only the host can change room settings.' };
    }
    if (room.phase !== 'lobby') {
      return { ok: false, error: 'Settings can only be changed in the lobby.' };
    }

    if (typeof patch.maxPlayers === 'number') {
      const allowedFormats = [2, 4, 5, 6];
      const requested = Math.round(patch.maxPlayers);
      const valid = allowedFormats.find((n) => n >= Math.max(room.players.length, requested)) ?? 6;
      room.settings.maxPlayers = valid;
      room.boardFormat = resolveBoardFormat(valid);
    }
    if (typeof patch.bonusTurnOnCaptureOrHome === 'boolean') {
      room.settings.bonusTurnOnCaptureOrHome = patch.bonusTurnOnCaptureOrHome;
    }
    if (typeof patch.turnTimerSeconds === 'number') {
      room.settings.turnTimerSeconds = Math.max(10, Math.min(90, Math.round(patch.turnTimerSeconds)));
    }

    room.seq++;
    this.callbacks.onStateChanged(room);
    return { ok: true };
  }

  kickPlayer(
    socketId: string,
    targetPlayerId: string
  ): { ok: boolean; error?: string } {
    const seat = this.getSeat(socketId);
    if (!seat) return { ok: false, error: 'Not in a room.' };
    const { room, player } = seat;

    if (!player.isHost) {
      return { ok: false, error: 'Only the host can kick players.' };
    }
    if (targetPlayerId === player.id) {
      return { ok: false, error: 'You cannot kick yourself.' };
    }

    const targetIdx = room.players.findIndex((p) => p.id === targetPlayerId);
    if (targetIdx === -1) {
      return { ok: false, error: 'Player not found.' };
    }

    const [target] = room.players.splice(targetIdx, 1);
    const dcTimer = room.disconnectTimers.get(target.id);
    if (dcTimer) {
      clearTimeout(dcTimer);
      room.disconnectTimers.delete(target.id);
    }

    if (target.socketId) {
      this.socketToSeat.delete(target.socketId);
      this.callbacks.onPlayerKicked(target.socketId, 'You were removed from the room by the host.');
    }

    appendLog(room, createLog('system', `${target.name} was kicked by the host.`, target.color));

    if (room.phase === 'playing') {
      if (room.players.filter((p) => p.rank === null).length <= 1) {
        finalizeGameIfDone(room);
      } else if (room.currentTurnPlayerId === target.id) {
        advanceTurn(room, this.engineCallbacks);
        return { ok: true };
      }
    }

    room.seq++;
    this.callbacks.onStateChanged(room);
    return { ok: true };
  }

  leaveRoom(socketId: string): void {
    const seat = this.getSeat(socketId);
    if (!seat) return;
    const { room, player } = seat;

    this.socketToSeat.delete(socketId);

    const dcTimer = room.disconnectTimers.get(player.id);
    if (dcTimer) {
      clearTimeout(dcTimer);
      room.disconnectTimers.delete(player.id);
    }

    const idx = room.players.findIndex((p) => p.id === player.id);
    if (idx !== -1) {
      room.players.splice(idx, 1);
    }

    if (room.players.length === 0) {
      this.destroyRoom(room.code, 'Room closed because all players left.');
      return;
    }

    if (player.isHost) {
      const nextHost = room.players.find((p) => p.connected) ?? room.players[0];
      if (nextHost) {
        nextHost.isHost = true;
        appendLog(room, createLog('system', `${nextHost.name} is now the host.`, nextHost.color));
      }
    }

    appendLog(room, createLog('system', `${player.name} left the room.`, player.color));

    // If nobody is connected anymore, schedule cleanup after grace period
    if (!room.players.some((p) => p.connected)) {
      this.scheduleEmptyRoomCleanup(room);
    }

    if (room.phase === 'playing') {
      if (room.players.filter((p) => p.rank === null).length <= 1) {
        finalizeGameIfDone(room);
      } else if (room.currentTurnPlayerId === player.id) {
        advanceTurn(room, this.engineCallbacks);
        return;
      }
    }

    room.seq++;
    this.callbacks.onStateChanged(room);
  }

  handleDisconnect(socketId: string): void {
    const seat = this.getSeat(socketId);
    if (!seat) return;
    const { room, player } = seat;

    this.socketToSeat.delete(socketId);
    player.socketId = null;
    player.connected = false;
    player.micOn = false;
    player.disconnectedAt = Date.now();

    appendLog(
      room,
      createLog('system', `${player.name} disconnected (60s to reconnect).`, player.color)
    );

    // If it's their turn right now, switch to short disconnected auto-play/skip timer
    if (
      room.phase === 'playing' &&
      room.currentTurnPlayerId === player.id &&
      room.turnPhase !== 'resolving'
    ) {
      scheduleTurnTimer(room, this.engineCallbacks);
    }

    const existingTimer = room.disconnectTimers.get(player.id);
    if (existingTimer) clearTimeout(existingTimer);

    const timer = setTimeout(() => {
      room.disconnectTimers.delete(player.id);
      this.handleReconnectExpired(room.code, player.id);
    }, RECONNECT_GRACE_MS);

    room.disconnectTimers.set(player.id, timer);

    if (!room.players.some((p) => p.connected)) {
      this.scheduleEmptyRoomCleanup(room);
    }

    room.seq++;
    this.callbacks.onStateChanged(room);
  }

  private handleReconnectExpired(roomCode: string, playerId: string): void {
    const room = this.rooms.get(roomCode);
    if (!room) return;
    const player = room.players.find((p) => p.id === playerId);
    if (!player || player.connected) return;

    if (room.phase === 'lobby') {
      room.players = room.players.filter((p) => p.id !== playerId);
      if (room.players.length === 0) {
        this.destroyRoom(roomCode, 'Room closed (empty).');
        return;
      }
      if (player.isHost) {
        const nextHost = room.players.find((p) => p.connected) ?? room.players[0];
        if (nextHost) nextHost.isHost = true;
      }
      appendLog(
        room,
        createLog('system', `${player.name} did not reconnect and was removed.`, player.color)
      );
    } else {
      // In-game: expire their reclaim token and transfer host if needed; turns stay auto-skipped
      player.playerToken = '';
      if (player.isHost) {
        const nextHost = room.players.find((p) => p.connected && p.id !== player.id);
        if (nextHost) {
          player.isHost = false;
          nextHost.isHost = true;
          appendLog(
            room,
            createLog('system', `Host transferred to ${nextHost.name}.`, nextHost.color)
          );
        }
      }
    }

    if (!room.players.some((p) => p.connected)) {
      this.destroyRoom(roomCode, 'Room closed due to inactivity.');
      return;
    }

    room.seq++;
    this.callbacks.onStateChanged(room);
  }

  private scheduleEmptyRoomCleanup(room: ServerRoom): void {
    if (room.emptyRoomTimerHandle) clearTimeout(room.emptyRoomTimerHandle);
    room.emptyRoomTimerHandle = setTimeout(() => {
      room.emptyRoomTimerHandle = null;
      if (!room.players.some((p) => p.connected)) {
        this.destroyRoom(room.code, 'Room closed (all players disconnected).');
      }
    }, RECONNECT_GRACE_MS);
  }

  private destroyRoom(roomCode: string, reason: string): void {
    const room = this.rooms.get(roomCode);
    if (!room) return;
    clearRoomTimers(room);
    for (const p of room.players) {
      if (p.socketId) {
        this.socketToSeat.delete(p.socketId);
      }
    }
    this.rooms.delete(roomCode);
    this.roomLastActiveAt.delete(roomCode);
    this.callbacks.onRoomClosed(roomCode, reason);
  }

  shutdown(): void {
    if (this.idleSweepTimer) {
      clearInterval(this.idleSweepTimer);
      this.idleSweepTimer = null;
    }
    for (const room of this.rooms.values()) {
      clearRoomTimers(room);
    }
    this.rooms.clear();
    this.roomLastActiveAt.clear();
    this.socketToSeat.clear();
  }

  startGame(socketId: string): { ok: boolean; error?: string } {
    const seat = this.getSeat(socketId);
    if (!seat) return { ok: false, error: 'Not in a room.' };
    return startGameInRoom(seat.room, seat.player.id, this.engineCallbacks);
  }

  rollDice(socketId: string): { ok: boolean; error?: string } {
    const seat = this.getSeat(socketId);
    if (!seat) return { ok: false, error: 'Not in a room.' };
    return executeRoll(seat.room, seat.player.id, this.engineCallbacks);
  }

  moveToken(socketId: string, tokenIndex: number): { ok: boolean; error?: string } {
    const seat = this.getSeat(socketId);
    if (!seat) return { ok: false, error: 'Not in a room.' };
    return executeMove(seat.room, seat.player.id, tokenIndex, this.engineCallbacks);
  }

  playAgain(socketId: string): { ok: boolean; error?: string } {
    const seat = this.getSeat(socketId);
    if (!seat) return { ok: false, error: 'Not in a room.' };
    const { room, player } = seat;

    if (!player.isHost) {
      return { ok: false, error: 'Only the host can start a rematch.' };
    }

    clearTurnTimers(room);

    // Drop permanently disconnected seats before returning to lobby
    room.players = room.players.filter((p) => p.connected || p.playerToken !== '');
    if (room.players.length === 0) {
      this.destroyRoom(room.code, 'Room closed.');
      return { ok: false, error: 'Room is empty.' };
    }

    for (const p of room.players) {
      p.lives = MAX_PLAYER_LIVES;
      p.rank = null;
      p.tokens = createInitialTokens(p.color);
    }

    room.phase = 'lobby';
    room.currentTurnPlayerId = null;
    room.turnPhase = 'awaiting_roll';
    room.diceValue = null;
    room.turnExpiresAt = null;
    room.consecutiveSixes = 0;
    room.validMoves = [];
    room.winners = [];
    room.lastMove = null;

    appendLog(room, createLog('system', `${player.name} reset the room for a new game.`));
    room.seq++;
    this.callbacks.onStateChanged(room);
    return { ok: true };
  }

  setVoiceState(socketId: string, enabled: boolean): void {
    const seat = this.getSeat(socketId);
    if (!seat) return;
    const { room, player } = seat;
    if (player.micOn === enabled) return;
    player.micOn = enabled;
    room.seq++;
    this.callbacks.onStateChanged(room);
  }

  getVoiceRelayTarget(
    socketId: string,
    targetPlayerId: string
  ): { fromPlayerId: string; targetSocketId: string } | null {
    const seat = this.getSeat(socketId);
    if (!seat || targetPlayerId === seat.player.id) return null;
    const target = seat.room.players.find(
      (p) => p.id === targetPlayerId && p.connected && p.socketId
    );
    if (!target || !target.socketId) return null;
    return {
      fromPlayerId: seat.player.id,
      targetSocketId: target.socketId,
    };
  }

  sendGift(
    socketId: string,
    targetPlayerId: string,
    stickerId: StickerId
  ): {
    ok: boolean;
    error?: string;
    senderSocketId?: string;
    targetSocketId?: string;
    event?: GiftStickerEvent;
  } {
    const seat = this.getSeat(socketId);
    if (!seat) return { ok: false, error: 'Not in a room.' };
    if (targetPlayerId === seat.player.id) {
      return { ok: false, error: 'Choose another player to send a gift.' };
    }
    const validSticker = STICKER_CATALOG.some((s) => s.id === stickerId);
    if (!validSticker) {
      return { ok: false, error: 'Invalid sticker.' };
    }
    const target = seat.room.players.find(
      (p) => p.id === targetPlayerId && p.connected && p.socketId
    );
    if (!target || !target.socketId) {
      return { ok: false, error: 'That player is currently offline.' };
    }
    const event: GiftStickerEvent = {
      id: crypto.randomUUID(),
      fromPlayerId: seat.player.id,
      fromName: seat.player.name,
      targetPlayerId: target.id,
      stickerId,
      timestamp: Date.now(),
    };
    return {
      ok: true,
      senderSocketId: socketId,
      targetSocketId: target.socketId,
      event,
    };
  }
}
