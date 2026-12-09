import {
  getBoardSpec,
  getTrackIndexForStep,
} from './board.js';
import { BoardFormat, MoveOption, Player, TokenState } from './types.js';

export function createInitialTokens(color: Player['color']): TokenState[] {
  return [0, 1, 2, 3].map((index) => ({
    index,
    color,
    step: -1,
  }));
}

export function hasPlayerFinished(player: Player, format: BoardFormat): boolean {
  const { finishStep } = getBoardSpec(format);
  return player.tokens.every((t) => t.step === finishStep);
}

export function isTrackSquareSafe(
  format: BoardFormat,
  trackIndex: number | null
): boolean {
  if (trackIndex === null) return true;
  return getBoardSpec(format).safeTrackIndices.has(trackIndex);
}

/**
 * Compute all legal moves for a player given the current dice roll and board format.
 */
export function computeValidMoves(
  player: Player,
  diceValue: number,
  allPlayers: Player[],
  format: BoardFormat
): MoveOption[] {
  if (player.rank !== null) return [];
  if (diceValue < 1 || diceValue > 6) return [];

  const { finishStep } = getBoardSpec(format);
  const moves: MoveOption[] = [];

  for (const token of player.tokens) {
    if (token.step >= finishStep) continue;

    if (token.step === -1) {
      if (diceValue !== 6) continue;
      const toStep = 0;
      const destTrack = getTrackIndexForStep(format, player.armIndex, toStep);
      const wouldCapture =
        destTrack !== null &&
        !isTrackSquareSafe(format, destTrack) &&
        hasOpponentTokenAt(allPlayers, player.id, destTrack, format);

      moves.push({
        tokenIndex: token.index,
        fromStep: -1,
        toStep,
        stepsTraversed: [0],
        wouldCapture,
        wouldReachHome: false,
      });
      continue;
    }

    const toStep = token.step + diceValue;
    if (toStep > finishStep) {
      // Exact roll required to enter final home
      continue;
    }

    const stepsTraversed: number[] = [];
    for (let s = token.step + 1; s <= toStep; s++) {
      stepsTraversed.push(s);
    }

    const destTrack = getTrackIndexForStep(format, player.armIndex, toStep);
    const wouldCapture =
      destTrack !== null &&
      !isTrackSquareSafe(format, destTrack) &&
      hasOpponentTokenAt(allPlayers, player.id, destTrack, format);

    moves.push({
      tokenIndex: token.index,
      fromStep: token.step,
      toStep,
      stepsTraversed,
      wouldCapture,
      wouldReachHome: toStep === finishStep,
    });
  }

  return moves;
}

function hasOpponentTokenAt(
  allPlayers: Player[],
  movingPlayerId: string,
  trackIndex: number,
  format: BoardFormat
): boolean {
  for (const other of allPlayers) {
    if (other.id === movingPlayerId) continue;
    for (const token of other.tokens) {
      if (getTrackIndexForStep(format, other.armIndex, token.step) === trackIndex) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Deterministic smart auto-move selector for timeouts and disconnected players.
 */
export function pickAutoMove(
  player: Player,
  validMoves: MoveOption[],
  format: BoardFormat
): MoveOption | null {
  if (validMoves.length === 0) return null;
  const { homeColumnStartStep } = getBoardSpec(format);

  const scored = validMoves.map((move) => {
    let score = 0;
    if (move.wouldReachHome) score += 1000;
    if (move.wouldCapture) score += 500;
    const destTrack = getTrackIndexForStep(format, player.armIndex, move.toStep);
    if (destTrack !== null && isTrackSquareSafe(format, destTrack)) score += 150;
    if (move.fromStep === -1) score += 200;
    if (move.toStep >= homeColumnStartStep) score += 180;
    score += move.toStep;
    return { move, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored[0].move;
}
