import crypto from 'node:crypto';
import {
  BoardFormat,
  COLOR_META,
  MAX_PLAYER_LIVES,
  PLAYER_COLORS,
  Player,
  PlayerColor,
  RECOMMENDED_COLOR_SLOTS,
  RoomSettings,
  RoomState,
  LogEntry,
  LastMoveEvent,
  computeValidMoves,
  createInitialTokens,
  getActiveArmsForFormat,
  getBoardSpec,
  getTrackIndexForStep,
  hasPlayerFinished,
  isTrackSquareSafe,
  pickAutoMove,
  resolveBoardFormat,
} from '@ludo/shared';

export interface ServerPlayer extends Player {
  socketId: string | null;
  playerToken: string;
}

export interface ServerRoom {
  code: string;
  phase: RoomState['phase'];
  boardFormat: BoardFormat;
  settings: RoomSettings;
  players: ServerPlayer[];
  currentTurnPlayerId: string | null;
  turnPhase: RoomState['turnPhase'];
  diceValue: number | null;
  turnExpiresAt: number | null;
  consecutiveSixes: number;
  validMoves: RoomState['validMoves'];
  winners: string[];
  logs: LogEntry[];
  lastMove: LastMoveEvent | null;
  seq: number;
  turnTimerHandle: NodeJS.Timeout | null;
  resolvingTimerHandle: NodeJS.Timeout | null;
  disconnectTimers: Map<string, NodeJS.Timeout>;
  emptyRoomTimerHandle: NodeJS.Timeout | null;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_LOGS = 80;
export const RECONNECT_GRACE_MS = 60_000;
const DISCONNECTED_AUTOPLAY_DELAY_MS = 1_500;
const AUTO_SKIP_HOLD_MS = 950;
const THREE_SIXES_HOLD_MS = 1_200;

export function generateRoomCode(existingCodes: Set<string>): string {
  for (let attempt = 0; attempt < 50; attempt++) {
    let code = '';
    for (let i = 0; i < 5; i++) {
      code += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
    }
    if (!existingCodes.has(code)) return code;
  }
  throw new Error('Failed to generate unique room code');
}

export function sanitizePlayerName(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, 20);
}

export function createLog(
  type: LogEntry['type'],
  message: string,
  color?: PlayerColor
): LogEntry {
  return {
    id: crypto.randomUUID(),
    timestamp: Date.now(),
    type,
    message,
    color,
  };
}

export function appendLog(room: ServerRoom, entry: LogEntry): void {
  room.logs.push(entry);
  if (room.logs.length > MAX_LOGS) {
    room.logs.splice(0, room.logs.length - MAX_LOGS);
  }
}

export function toPublicRoomState(room: ServerRoom): RoomState {
  return {
    code: room.code,
    phase: room.phase,
    boardFormat: room.boardFormat,
    settings: { ...room.settings },
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      armIndex: p.armIndex,
      isHost: p.isHost,
      connected: p.connected,
      disconnectedAt: p.disconnectedAt,
      micOn: p.micOn,
      lives: p.lives,
      rank: p.rank,
      tokens: p.tokens.map((t) => ({ ...t })),
    })),
    currentTurnPlayerId: room.currentTurnPlayerId,
    turnPhase: room.turnPhase,
    diceValue: room.diceValue,
    turnExpiresAt: room.turnExpiresAt,
    consecutiveSixes: room.consecutiveSixes,
    validMoves: room.validMoves.map((m) => ({
      ...m,
      stepsTraversed: [...m.stepsTraversed],
    })),
    winners: [...room.winners],
    logs: [...room.logs],
    lastMove: room.lastMove ? { ...room.lastMove } : null,
    seq: room.seq,
  };
}

export function pickAvailableColor(room: ServerRoom): PlayerColor | null {
  const taken = new Set(room.players.map((p) => p.color));
  const nextCount = room.players.length + 1;
  const recommended = RECOMMENDED_COLOR_SLOTS[nextCount] ?? PLAYER_COLORS;

  for (const c of recommended) {
    if (!taken.has(c)) return c;
  }
  for (const c of PLAYER_COLORS) {
    if (!taken.has(c)) return c;
  }
  return null;
}

export function clearRoomTimers(room: ServerRoom): void {
  if (room.turnTimerHandle) {
    clearTimeout(room.turnTimerHandle);
    room.turnTimerHandle = null;
  }
  if (room.resolvingTimerHandle) {
    clearTimeout(room.resolvingTimerHandle);
    room.resolvingTimerHandle = null;
  }
  if (room.emptyRoomTimerHandle) {
    clearTimeout(room.emptyRoomTimerHandle);
    room.emptyRoomTimerHandle = null;
  }
  for (const timer of room.disconnectTimers.values()) {
    clearTimeout(timer);
  }
  room.disconnectTimers.clear();
}

export function clearTurnTimers(room: ServerRoom): void {
  if (room.turnTimerHandle) {
    clearTimeout(room.turnTimerHandle);
    room.turnTimerHandle = null;
  }
  if (room.resolvingTimerHandle) {
    clearTimeout(room.resolvingTimerHandle);
    room.resolvingTimerHandle = null;
  }
}

export function getNextActivePlayer(
  room: ServerRoom,
  fromPlayerId: string | null
): ServerPlayer | null {
  const unfinished = room.players.filter((p) => p.rank === null);
  if (unfinished.length === 0) return null;
  if (!fromPlayerId) return unfinished[0];

  const currentIdx = room.players.findIndex((p) => p.id === fromPlayerId);
  if (currentIdx === -1) return unfinished[0];

  for (let offset = 1; offset <= room.players.length; offset++) {
    const candidate = room.players[(currentIdx + offset) % room.players.length];
    if (candidate.rank === null) {
      return candidate;
    }
  }
  return null;
}

export interface EngineCallbacks {
  onStateChanged: (room: ServerRoom) => void;
  onDiceRolled: (
    room: ServerRoom,
    payload: {
      playerId: string;
      color: PlayerColor;
      value: number;
      consecutiveSixes: number;
      cancelled: boolean;
    }
  ) => void;
  onTokenMoved: (room: ServerRoom, event: LastMoveEvent) => void;
  onPlayerAutoExited?: (room: ServerRoom, player: ServerPlayer, reason: string) => void;
}

export function scheduleTurnTimer(
  room: ServerRoom,
  callbacks: EngineCallbacks
): void {
  clearTurnTimers(room);
  if (room.phase !== 'playing' || !room.currentTurnPlayerId) {
    room.turnExpiresAt = null;
    return;
  }

  const activePlayer = room.players.find((p) => p.id === room.currentTurnPlayerId);
  if (!activePlayer) return;

  const durationMs = activePlayer.connected
    ? room.settings.turnTimerSeconds * 1000
    : DISCONNECTED_AUTOPLAY_DELAY_MS;

  room.turnExpiresAt = Date.now() + durationMs;

  room.turnTimerHandle = setTimeout(() => {
    room.turnTimerHandle = null;
    handleTurnTimeout(room, callbacks);
  }, durationMs);
}

export function handleTurnTimeout(
  room: ServerRoom,
  callbacks: EngineCallbacks
): void {
  if (room.phase !== 'playing' || !room.currentTurnPlayerId) return;
  const player = room.players.find((p) => p.id === room.currentTurnPlayerId);
  if (!player) return;

  // Deduct 1 life for missing a turn; auto-exit at 0 lives
  player.lives = Math.max(0, player.lives - 1);
  if (player.lives <= 0) {
    autoExitPlayer(room, player, callbacks);
    return;
  }

  if (!player.connected) {
    // Disconnected player: auto-skip or auto-play cleanly
    if (room.turnPhase === 'awaiting_roll') {
      appendLog(
        room,
        createLog(
          'system',
          `${player.name} is disconnected — turn skipped (${player.lives} lives left).`,
          player.color
        )
      );
      advanceTurn(room, callbacks);
      return;
    }
    if (room.turnPhase === 'awaiting_move') {
      const auto = pickAutoMove(player, room.validMoves, room.boardFormat);
      if (auto) {
        executeMove(room, player.id, auto.tokenIndex, callbacks, true);
      } else {
        advanceTurn(room, callbacks);
      }
      return;
    }
  }

  // Connected player timed out
  if (room.turnPhase === 'awaiting_roll') {
    appendLog(
      room,
      createLog(
        'system',
        `${player.name} ran out of time — auto-rolling (${player.lives} lives left).`,
        player.color
      )
    );
    executeRoll(room, player.id, callbacks, true);
  } else if (room.turnPhase === 'awaiting_move') {
    const auto = pickAutoMove(player, room.validMoves, room.boardFormat);
    if (auto) {
      executeMove(room, player.id, auto.tokenIndex, callbacks, true);
    } else {
      advanceTurn(room, callbacks);
    }
  }
}

function autoExitPlayer(
  room: ServerRoom,
  player: ServerPlayer,
  callbacks: EngineCallbacks
): void {
  clearTurnTimers(room);
  const nextAfter = getNextActivePlayer(room, player.id);

  const dcTimer = room.disconnectTimers.get(player.id);
  if (dcTimer) {
    clearTimeout(dcTimer);
    room.disconnectTimers.delete(player.id);
  }

  room.players = room.players.filter((p) => p.id !== player.id);

  if (player.isHost && room.players.length > 0) {
    const nextHost = room.players.find((p) => p.connected) ?? room.players[0];
    if (nextHost) {
      nextHost.isHost = true;
    }
  }

  appendLog(
    room,
    createLog(
      'system',
      `${player.name} lost all ${MAX_PLAYER_LIVES} lives and was auto-exited.`,
      player.color
    )
  );

  callbacks.onPlayerAutoExited?.(
    room,
    player,
    `You missed ${MAX_PLAYER_LIVES} turns and were auto-exited from the game.`
  );

  if (room.players.length === 0) {
    return;
  }

  if (room.players.filter((p) => p.rank === null).length <= 1) {
    finalizeGameIfDone(room);
    room.seq++;
    callbacks.onStateChanged(room);
    return;
  }

  room.currentTurnPlayerId = nextAfter && nextAfter.id !== player.id
    ? nextAfter.id
    : room.players.find((p) => p.rank === null)?.id ?? null;
  room.turnPhase = 'awaiting_roll';
  room.diceValue = null;
  room.consecutiveSixes = 0;
  room.validMoves = [];
  scheduleTurnTimer(room, callbacks);
  room.seq++;
  callbacks.onStateChanged(room);
}

export function advanceTurn(room: ServerRoom, callbacks: EngineCallbacks): void {
  clearTurnTimers(room);
  const unfinished = room.players.filter((p) => p.rank === null);
  if (unfinished.length <= 1) {
    finalizeGameIfDone(room);
    room.seq++;
    callbacks.onStateChanged(room);
    return;
  }

  const next = getNextActivePlayer(room, room.currentTurnPlayerId);
  if (!next) {
    finalizeGameIfDone(room);
    room.seq++;
    callbacks.onStateChanged(room);
    return;
  }

  room.currentTurnPlayerId = next.id;
  room.turnPhase = 'awaiting_roll';
  room.diceValue = null;
  room.consecutiveSixes = 0;
  room.validMoves = [];
  scheduleTurnTimer(room, callbacks);
  room.seq++;
  callbacks.onStateChanged(room);
}

export function finalizeGameIfDone(room: ServerRoom): boolean {
  const unfinished = room.players.filter((p) => p.rank === null);
  if (unfinished.length <= 1 && room.phase === 'playing') {
    if (unfinished.length === 1) {
      const last = unfinished[0];
      last.rank = room.winners.length + 1;
      room.winners.push(last.id);
    }
    clearTurnTimers(room);
    room.phase = 'finished';
    room.currentTurnPlayerId = null;
    room.turnPhase = 'awaiting_roll';
    room.turnExpiresAt = null;
    room.validMoves = [];
    const winnerPlayer = room.players.find((p) => p.id === room.winners[0]);
    if (winnerPlayer) {
      appendLog(
        room,
        createLog('win', `Game over! ${winnerPlayer.name} wins 1st place!`, winnerPlayer.color)
      );
    }
    return true;
  }
  return false;
}

export function startGameInRoom(
  room: ServerRoom,
  playerId: string,
  callbacks: EngineCallbacks
): { ok: boolean; error?: string } {
  const player = room.players.find((p) => p.id === playerId);
  if (!player?.isHost) {
    return { ok: false, error: 'Only the host can start the game.' };
  }
  if (room.phase !== 'lobby') {
    return { ok: false, error: 'Game has already started.' };
  }
  if (room.players.length < 2) {
    return { ok: false, error: 'At least 2 players are required to start.' };
  }

  // Resolve board format from active player count (2p, 4p, 5p, or 6p)
  const format = resolveBoardFormat(room.players.length);
  room.boardFormat = format;
  const activeArms = getActiveArmsForFormat(format);

  // Sort clockwise by chosen color order, then assign active armIndex for this board format
  room.players.sort(
    (a, b) => COLOR_META[a.color].armIndex - COLOR_META[b.color].armIndex
  );

  room.players.forEach((p, idx) => {
    p.armIndex = activeArms[idx];
    p.lives = MAX_PLAYER_LIVES;
    p.rank = null;
    p.tokens = createInitialTokens(p.color);
  });

  room.phase = 'playing';
  room.winners = [];
  room.lastMove = null;
  room.diceValue = null;
  room.consecutiveSixes = 0;
  room.validMoves = [];
  room.currentTurnPlayerId = room.players[0].id;
  room.turnPhase = 'awaiting_roll';

  appendLog(
    room,
    createLog(
      'system',
      `Game started with ${room.players.length} players! ${room.players[0].name} rolls first.`,
      room.players[0].color
    )
  );

  scheduleTurnTimer(room, callbacks);
  room.seq++;
  callbacks.onStateChanged(room);
  return { ok: true };
}

export function executeRoll(
  room: ServerRoom,
  playerId: string,
  callbacks: EngineCallbacks,
  isAuto = false,
  forcedRoll?: number
): { ok: boolean; error?: string } {
  if (room.phase !== 'playing') {
    return { ok: false, error: 'Game is not in progress.' };
  }
  if (room.currentTurnPlayerId !== playerId) {
    return { ok: false, error: 'Not your turn.' };
  }
  if (room.turnPhase !== 'awaiting_roll') {
    return { ok: false, error: 'Dice has already been rolled this turn.' };
  }

  const player = room.players.find((p) => p.id === playerId);
  if (!player) return { ok: false, error: 'Player not found.' };

  clearTurnTimers(room);

  const value =
    forcedRoll !== undefined ? forcedRoll : crypto.randomInt(1, 7);
  room.diceValue = value;

  const newConsecutiveSixes = value === 6 ? room.consecutiveSixes + 1 : 0;
  room.consecutiveSixes = newConsecutiveSixes;

  // Three consecutive 6s cancels the turn
  if (newConsecutiveSixes >= 3) {
    room.turnPhase = 'resolving';
    room.validMoves = [];
    appendLog(
      room,
      createLog(
        'penalty',
        `${player.name} rolled three 6s in a row — turn cancelled!`,
        player.color
      )
    );
    room.seq++;
    callbacks.onDiceRolled(room, {
      playerId: player.id,
      color: player.color,
      value,
      consecutiveSixes: newConsecutiveSixes,
      cancelled: true,
    });
    callbacks.onStateChanged(room);

    room.resolvingTimerHandle = setTimeout(() => {
      room.resolvingTimerHandle = null;
      advanceTurn(room, callbacks);
    }, THREE_SIXES_HOLD_MS);

    return { ok: true };
  }

  const validMoves = computeValidMoves(player, value, room.players, room.boardFormat);
  room.validMoves = validMoves;

  appendLog(
    room,
    createLog(
      'roll',
      `${player.name} rolled a ${value}${isAuto ? ' (auto)' : ''}.`,
      player.color
    )
  );

  callbacks.onDiceRolled(room, {
    playerId: player.id,
    color: player.color,
    value,
    consecutiveSixes: newConsecutiveSixes,
    cancelled: false,
  });

  if (validMoves.length === 0) {
    room.turnPhase = 'resolving';
    appendLog(
      room,
      createLog('info', `${player.name} has no valid moves — turn skipped.`, player.color)
    );
    room.seq++;
    callbacks.onStateChanged(room);

    room.resolvingTimerHandle = setTimeout(() => {
      room.resolvingTimerHandle = null;
      advanceTurn(room, callbacks);
    }, AUTO_SKIP_HOLD_MS);

    return { ok: true };
  }

  room.turnPhase = 'awaiting_move';
  scheduleTurnTimer(room, callbacks);
  room.seq++;
  callbacks.onStateChanged(room);

  // If this was an auto-roll on timeout, immediately auto-pick a move after a short beat
  if (isAuto) {
    const auto = pickAutoMove(player, validMoves, room.boardFormat);
    if (auto) {
      room.resolvingTimerHandle = setTimeout(() => {
        room.resolvingTimerHandle = null;
        executeMove(room, player.id, auto.tokenIndex, callbacks, true);
      }, 650);
    }
  }

  return { ok: true };
}

export function executeMove(
  room: ServerRoom,
  playerId: string,
  tokenIndex: number,
  callbacks: EngineCallbacks,
  isAuto = false
): { ok: boolean; error?: string } {
  if (room.phase !== 'playing') {
    return { ok: false, error: 'Game is not in progress.' };
  }
  if (room.currentTurnPlayerId !== playerId) {
    return { ok: false, error: 'Not your turn.' };
  }
  if (room.turnPhase !== 'awaiting_move') {
    return { ok: false, error: 'Roll the dice before moving a token.' };
  }

  const player = room.players.find((p) => p.id === playerId);
  if (!player) return { ok: false, error: 'Player not found.' };

  const move = room.validMoves.find((m) => m.tokenIndex === tokenIndex);
  if (!move) {
    return { ok: false, error: 'That token cannot make a legal move.' };
  }

  clearTurnTimers(room);

  const token = player.tokens[tokenIndex];
  const rolledValue = room.diceValue ?? 0;
  token.step = move.toStep;

  const spec = getBoardSpec(room.boardFormat);

  // Check captures on non-safe main-track squares
  const capturedTokens: LastMoveEvent['capturedTokens'] = [];
  if (move.toStep >= 0 && move.toStep < spec.homeColumnStartStep) {
    const destTrack = getTrackIndexForStep(room.boardFormat, player.armIndex, move.toStep);
    if (destTrack !== null && !isTrackSquareSafe(room.boardFormat, destTrack)) {
      for (const other of room.players) {
        if (other.id === player.id) continue;
        for (const otherToken of other.tokens) {
          if (getTrackIndexForStep(room.boardFormat, other.armIndex, otherToken.step) === destTrack) {
            const capturedAt = otherToken.step;
            otherToken.step = -1;
            capturedTokens.push({
              playerId: other.id,
              color: other.color,
              tokenIndex: otherToken.index,
              atStep: capturedAt,
            });
            appendLog(
              room,
              createLog(
                'capture',
                `${player.name} captured ${other.name}'s token!`,
                player.color
              )
            );
          }
        }
      }
    }
  }

  const reachedHome = move.toStep === spec.finishStep;
  if (reachedHome) {
    appendLog(
      room,
      createLog('home', `${player.name}'s token reached home!`, player.color)
    );
  } else if (move.fromStep === -1) {
    appendLog(
      room,
      createLog(
        'move',
        `${player.name} brought a token onto the board${isAuto ? ' (auto)' : ''}.`,
        player.color
      )
    );
  }

  // Check player win condition
  let playerJustFinished = false;
  if (hasPlayerFinished(player, room.boardFormat) && player.rank === null) {
    playerJustFinished = true;
    player.rank = room.winners.length + 1;
    room.winners.push(player.id);
    const ordinal =
      player.rank === 1
        ? '1st'
        : player.rank === 2
        ? '2nd'
        : player.rank === 3
        ? '3rd'
        : `${player.rank}th`;
    appendLog(
      room,
      createLog('win', `${player.name} finished in ${ordinal} place!`, player.color)
    );
  }

  const gameEnded = finalizeGameIfDone(room);

  // Determine bonus turn
  let grantedBonusTurn = false;
  if (!gameEnded && !playerJustFinished) {
    if (rolledValue === 6) {
      grantedBonusTurn = true;
      appendLog(
        room,
        createLog('bonus', `${player.name} rolled a 6 — extra turn!`, player.color)
      );
    } else if (
      room.settings.bonusTurnOnCaptureOrHome &&
      (capturedTokens.length > 0 || reachedHome)
    ) {
      grantedBonusTurn = true;
      room.consecutiveSixes = 0;
      const reason = capturedTokens.length > 0 ? 'capture' : 'reaching home';
      appendLog(
        room,
        createLog('bonus', `${player.name} gets a bonus turn for ${reason}!`, player.color)
      );
    }
  }

  const moveEvent: LastMoveEvent = {
    id: crypto.randomUUID(),
    playerId: player.id,
    color: player.color,
    tokenIndex,
    fromStep: move.fromStep,
    toStep: move.toStep,
    diceValue: rolledValue,
    capturedTokens,
    reachedHome,
    grantedBonusTurn,
    timestamp: Date.now(),
  };

  room.lastMove = moveEvent;
  room.validMoves = [];
  room.diceValue = null;

  callbacks.onTokenMoved(room, moveEvent);

  if (gameEnded) {
    room.seq++;
    callbacks.onStateChanged(room);
    return { ok: true };
  }

  if (grantedBonusTurn) {
    room.turnPhase = 'awaiting_roll';
    scheduleTurnTimer(room, callbacks);
    room.seq++;
    callbacks.onStateChanged(room);
    return { ok: true };
  }

  // Pass turn to next unfinished player
  const next = getNextActivePlayer(room, player.id);
  room.currentTurnPlayerId = next ? next.id : null;
  room.turnPhase = 'awaiting_roll';
  room.consecutiveSixes = 0;
  scheduleTurnTimer(room, callbacks);
  room.seq++;
  callbacks.onStateChanged(room);
  return { ok: true };
}
