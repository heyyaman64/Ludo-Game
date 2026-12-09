import crypto from 'node:crypto';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import {
  BOARD_FORMATS,
  MAX_PLAYER_LIVES,
  computeValidMoves,
  getBoardSpec,
  getTrackIndexForStep,
  resolveBoardFormat,
} from '@ludo/shared';
import {
  EngineCallbacks,
  executeMove,
  executeRoll,
  handleTurnTimeout,
  startGameInRoom,
} from './gameEngine.js';
import { RoomManager } from './roomManager.js';

function createMockCallbacks(): EngineCallbacks {
  return {
    onStateChanged: vi.fn(),
    onDiceRolled: vi.fn(),
    onTokenMoved: vi.fn(),
  };
}

function createManager() {
  return new RoomManager({
    onStateChanged: vi.fn(),
    onDiceRolled: vi.fn(),
    onTokenMoved: vi.fn(),
    onPlayerKicked: vi.fn(),
    onRoomClosed: vi.fn(),
  });
}

describe('Multi-format Ludo board geometry (2p, 4p, 5p, 6p)', () => {
  it('builds valid main tracks, safe squares, and paths for every board format', () => {
    expect(resolveBoardFormat(2)).toBe('2p');
    expect(resolveBoardFormat(3)).toBe('4p');
    expect(resolveBoardFormat(4)).toBe('4p');
    expect(resolveBoardFormat(5)).toBe('5p');
    expect(resolveBoardFormat(6)).toBe('6p');

    for (const fmt of BOARD_FORMATS) {
      const spec = getBoardSpec(fmt);
      expect(spec.mainTrackCells).toHaveLength(spec.mainTrackLength);
      expect(spec.safeTrackIndices.size).toBe(spec.armCount * 2);
      for (let arm = 0; arm < spec.armCount; arm++) {
        expect(spec.armPaths[arm]).toHaveLength(spec.finishStep + 1);
        expect(spec.safeTrackIndices.has(spec.startTrackIndexByArm[arm])).toBe(true);
        for (const pt of spec.armPaths[arm]) {
          expect(Number.isFinite(pt.x)).toBe(true);
          expect(Number.isFinite(pt.y)).toBe(true);
        }
      }
    }
  });

  it('maps step 0 to start square and homeColumnStartStep-1 to tip-middle square', () => {
    const spec6 = getBoardSpec('6p');
    for (let arm = 0; arm < 6; arm++) {
      expect(getTrackIndexForStep('6p', arm, 0)).toBe(arm * 11 + 7);
      expect(getTrackIndexForStep('6p', arm, spec6.homeColumnStartStep - 1)).toBe(
        arm * 11 + 5
      );
      expect(getTrackIndexForStep('6p', arm, spec6.homeColumnStartStep)).toBeNull();
      expect(getTrackIndexForStep('6p', arm, -1)).toBeNull();
    }
  });
});

describe('RoomManager & lobby validation', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('creates 5-char room, rejects duplicate names, invalid codes, and full rooms', () => {
    const rm = createManager();
    const res1 = rm.createRoom('sock1', 'Aman', 'tok-aman-1111');
    expect(res1.ok).toBe(true);
    expect(res1.code).toMatch(/^[A-Z2-9]{5}$/);
    const code = res1.code!;

    // Invalid code
    const badCode = rm.joinRoom('sock2', 'ZZZZZ', 'Rahul', 'tok-rahul-2222');
    expect(badCode.ok).toBe(false);

    // Duplicate name
    const dup = rm.joinRoom('sock2', code, 'aman', 'tok-rahul-2222');
    expect(dup.ok).toBe(false);

    // Join 5 more players up to 6
    const names = ['Rahul', 'Priya', 'Neha', 'Vikram', 'Zara'];
    names.forEach((n, i) => {
      const r = rm.joinRoom(`sock-${i + 2}`, code, n, `tok-${i + 2}-12345`);
      expect(r.ok).toBe(true);
    });

    // 7th player rejected (full)
    const full = rm.joinRoom('sock7', code, 'Extra', 'tok-7-123456');
    expect(full.ok).toBe(false);
  });

  it('supports reconnect within 60s and closes room when empty', () => {
    const rm = createManager();
    const res = rm.createRoom('sock1', 'Aman', 'tok-aman-1111');
    const code = res.code!;
    rm.joinRoom('sock2', code, 'Rahul', 'tok-rahul-2222');

    // Disconnect Aman
    rm.handleDisconnect('sock1');
    const room = rm.getRoom(code)!;
    expect(room.players[0].connected).toBe(false);

    // Reconnect within 30s with new socketId but same playerToken
    vi.advanceTimersByTime(30_000);
    const rejoin = rm.joinRoom('sock1-new', code, 'Aman', 'tok-aman-1111');
    expect(rejoin.ok).toBe(true);
    expect(room.players[0].connected).toBe(true);

    // Both leave explicitly -> room closes
    rm.leaveRoom('sock1-new');
    rm.leaveRoom('sock2');
    expect(rm.getRoomCount()).toBe(0);
  });
});

describe('Authoritative Ludo game rules', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('requires 6 to leave home, grants extra turn on 6, and cancels turn on 3 consecutive 6s', () => {
    const rm = createManager();
    const c1 = rm.createRoom('s1', 'Aman', 'tok-11111111');
    const code = c1.code!;
    rm.joinRoom('s2', code, 'Rahul', 'tok-22222222');
    const room = rm.getRoom(code)!;
    const cb = createMockCallbacks();

    startGameInRoom(room, room.players[0].id, cb);
    const p1 = room.players[0];
    const p2 = room.players[1];

    // Roll 4 -> no valid moves, auto-skips after hold
    executeRoll(room, p1.id, cb, false, 4);
    expect(room.validMoves).toHaveLength(0);
    vi.advanceTimersByTime(1000);
    expect(room.currentTurnPlayerId).toBe(p2.id);

    // p2 rolls 6 -> can leave home, gets bonus turn
    executeRoll(room, p2.id, cb, false, 6);
    expect(room.validMoves).toHaveLength(4);
    executeMove(room, p2.id, 0, cb);
    expect(p2.tokens[0].step).toBe(0);
    expect(room.currentTurnPlayerId).toBe(p2.id);
    expect(room.consecutiveSixes).toBe(1);

    // 2nd 6 -> still keeps turn
    executeRoll(room, p2.id, cb, false, 6);
    executeMove(room, p2.id, 0, cb);
    expect(p2.tokens[0].step).toBe(6);
    expect(room.consecutiveSixes).toBe(2);

    // 3rd consecutive 6 -> turn cancelled!
    executeRoll(room, p2.id, cb, false, 6);
    expect(room.turnPhase).toBe('resolving');
    vi.advanceTimersByTime(1300);
    expect(room.currentTurnPlayerId).toBe(p1.id);
  });

  it('captures on non-safe squares, respects safe squares, and honors bonus-turn toggle', () => {
    const rm = createManager();
    const c1 = rm.createRoom('s1', 'RedP', 'tok-11111111');
    const code = c1.code!;
    rm.joinRoom('s2', code, 'BlueP', 'tok-22222222');
    const room = rm.getRoom(code)!;
    const cb = createMockCallbacks();

    startGameInRoom(room, room.players[0].id, cb);
    expect(room.boardFormat).toBe('2p');
    const spec = getBoardSpec('2p');
    const red = room.players[0]; // arm 0, start = 8
    const blue = room.players[1]; // arm 2, start = 34

    // Place blue token at trackIndex 12 (red step 4 -> trackIndex (8+4)=12, non-safe)
    blue.tokens[0].step = (12 - 34 + 52) % 52;
    expect(getTrackIndexForStep('2p', blue.armIndex, blue.tokens[0].step)).toBe(12);
    expect(spec.safeTrackIndices.has(12)).toBe(false);

    // Place red token at step 1 (trackIndex 9), roll 3 -> lands on trackIndex 12 and captures!
    red.tokens[0].step = 1;
    executeRoll(room, red.id, cb, false, 3);
    expect(room.validMoves[0].wouldCapture).toBe(true);
    executeMove(room, red.id, 0, cb);

    expect(blue.tokens[0].step).toBe(-1); // sent back home
    expect(room.currentTurnPlayerId).toBe(red.id); // bonus turn granted

    // Now place blue token on safe star square (trackIndex 16 -> red step 8)
    blue.tokens[1].step = (16 - 34 + 52) % 52;
    expect(spec.safeTrackIndices.has(16)).toBe(true);
    executeRoll(room, red.id, cb, false, 4); // red step 4 + 4 = 8 (trackIndex 16)
    expect(room.validMoves[0].wouldCapture).toBe(false);
    executeMove(room, red.id, 0, cb);
    expect(blue.tokens[1].step).not.toBe(-1); // safe!
    expect(room.currentTurnPlayerId).toBe(blue.id); // no capture bonus
  });

  it('requires exact roll to enter final home and continues play for 2nd/3rd place rankings', () => {
    const rm = createManager();
    const c1 = rm.createRoom('s1', 'P1', 'tok-11111111');
    const code = c1.code!;
    rm.joinRoom('s2', code, 'P2', 'tok-22222222');
    rm.joinRoom('s3', code, 'P3', 'tok-33333333');
    const room = rm.getRoom(code)!;
    const cb = createMockCallbacks();

    startGameInRoom(room, room.players[0].id, cb);
    expect(room.boardFormat).toBe('4p');
    const spec = getBoardSpec('4p');
    const finish = spec.finishStep;
    const [p1, p2, p3] = room.players;

    // P1 has 3 tokens at finish and 1 token at finish - 2 (needs exact 2)
    p1.tokens[0].step = finish;
    p1.tokens[1].step = finish;
    p1.tokens[2].step = finish;
    p1.tokens[3].step = finish - 2;

    // Rolling 3 is overshoot -> no valid moves
    expect(computeValidMoves(p1, 3, room.players, '4p')).toHaveLength(0);

    // Rolling 2 -> exact finish -> P1 takes 1st place, game continues with P2 & P3!
    executeRoll(room, p1.id, cb, false, 2);
    executeMove(room, p1.id, 3, cb);

    expect(p1.rank).toBe(1);
    expect(room.phase).toBe('playing');
    expect(room.currentTurnPlayerId).toBe(p2.id);

    // P2 finishes -> takes 2nd place, P3 automatically takes 3rd place, game finishes!
    p2.tokens[0].step = finish;
    p2.tokens[1].step = finish;
    p2.tokens[2].step = finish;
    p2.tokens[3].step = finish - 1;
    executeRoll(room, p2.id, cb, false, 1);
    executeMove(room, p2.id, 3, cb);

    expect(p2.rank).toBe(2);
    expect(p3.rank).toBe(3);
    expect(room.phase).toBe('finished');
    expect(room.winners).toEqual([p1.id, p2.id, p3.id]);
  });

  it('gives 6 lives and auto-exits a player after 6 missed turns', () => {
    vi.spyOn(crypto, 'randomInt').mockImplementation((() => 2) as typeof crypto.randomInt);
    const onAutoExited = vi.fn();
    const rm = new RoomManager({
      onStateChanged: vi.fn(),
      onDiceRolled: vi.fn(),
      onTokenMoved: vi.fn(),
      onPlayerKicked: vi.fn(),
      onPlayerAutoExited: onAutoExited,
      onRoomClosed: vi.fn(),
    });
    const c1 = rm.createRoom('s1', 'P1', 'tok-11111111');
    const code = c1.code!;
    rm.joinRoom('s2', code, 'P2', 'tok-22222222');
    rm.joinRoom('s3', code, 'P3', 'tok-33333333');
    const room = rm.getRoom(code)!;

    const cb: EngineCallbacks = {
      onStateChanged: vi.fn(),
      onDiceRolled: vi.fn(),
      onTokenMoved: vi.fn(),
      onPlayerAutoExited: (_r, exited, reason) => {
        if (exited.socketId) onAutoExited(exited.socketId, reason);
      },
    };

    startGameInRoom(room, room.players[0].id, cb);
    const [p1, p2, p3] = room.players;
    expect(p1.lives).toBe(MAX_PLAYER_LIVES);
    expect(p2.lives).toBe(MAX_PLAYER_LIVES);

    // P1 misses 5 turns (timeout -> auto-roll/skip), then P2 & P3 take quick turns
    for (let i = 0; i < 5; i++) {
      expect(room.currentTurnPlayerId).toBe(p1.id);
      handleTurnTimeout(room, cb);
      vi.advanceTimersByTime(1500); // finish resolving auto-skip/auto-move
      expect(p1.lives).toBe(MAX_PLAYER_LIVES - (i + 1));

      // Advance P2 and P3 past their turns cleanly (roll 1 -> no valid move -> skip)
      if (room.currentTurnPlayerId === p2.id) {
        executeRoll(room, p2.id, cb, false, 1);
        vi.advanceTimersByTime(1100);
      }
      if (room.currentTurnPlayerId === p3.id) {
        executeRoll(room, p3.id, cb, false, 1);
        vi.advanceTimersByTime(1100);
      }
    }

    // 6th missed turn for P1 -> auto-exited!
    expect(p1.lives).toBe(1);
    expect(room.currentTurnPlayerId).toBe(p1.id);
    handleTurnTimeout(room, cb);

    expect(onAutoExited).toHaveBeenCalledTimes(1);
    expect(room.players.some((p) => p.id === p1.id)).toBe(false);
    expect(room.players).toHaveLength(2);
    expect(room.currentTurnPlayerId).toBe(p2.id);
    expect(room.phase).toBe('playing');
  });

  it('sends gift stickers only between sender and chosen target player', () => {
    const rm = createManager();
    const c1 = rm.createRoom('s1', 'Aman', 'tok-11111111');
    const code = c1.code!;
    const j2 = rm.joinRoom('s2', code, 'Rahul', 'tok-22222222');
    rm.joinRoom('s3', code, 'Priya', 'tok-33333333');

    // Cannot gift self
    const selfGift = rm.sendGift('s1', c1.playerId!, 'flower');
    expect(selfGift.ok).toBe(false);

    // Valid gift to Rahul
    const okGift = rm.sendGift('s1', j2.playerId!, 'kiss');
    expect(okGift.ok).toBe(true);
    expect(okGift.senderSocketId).toBe('s1');
    expect(okGift.targetSocketId).toBe('s2');
    expect(okGift.event?.targetPlayerId).toBe(j2.playerId);
    expect(okGift.event?.stickerId).toBe('kiss');
  });
});
