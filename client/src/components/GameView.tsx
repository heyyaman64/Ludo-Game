import React from 'react';
import { Medal, RotateCcw, Trophy } from 'lucide-react';
import { COLOR_META, GiftStickerEvent, RoomState, StickerId } from '@ludo/shared';
import { DiceRollVisual } from '../hooks/useLudoSocket';
import { HexagramBoard } from './HexagramBoard';

interface GameViewProps {
  room: RoomState;
  myPlayerId: string | null;
  diceVisual: DiceRollVisual | null;
  micOn: boolean;
  mutedPeerIds: Set<string>;
  speakingIds: Set<string>;
  activeGiftsByPlayer: Record<string, GiftStickerEvent>;
  onToggleMic: () => void;
  onToggleMutePeer: (peerId: string) => void;
  onSendGift: (targetPlayerId: string, stickerId: StickerId) => void;
  onRollDice: () => void;
  onMoveToken: (tokenIndex: number) => void;
  onPlayAgain: () => void;
  onLeaveRoom: () => void;
}

export const GameView: React.FC<GameViewProps> = ({
  room,
  myPlayerId,
  diceVisual,
  micOn,
  mutedPeerIds,
  speakingIds,
  activeGiftsByPlayer,
  onToggleMic,
  onToggleMutePeer,
  onSendGift,
  onRollDice,
  onMoveToken,
  onPlayAgain,
  onLeaveRoom,
}) => {
  const me = room.players.find((p) => p.id === myPlayerId);
  const isHost = Boolean(me?.isHost);
  const currentPlayer = room.players.find((p) => p.id === room.currentTurnPlayerId);
  const isMyTurn = currentPlayer?.id === myPlayerId;
  const activeMeta = currentPlayer ? COLOR_META[currentPlayer.color] : null;

  const rankedPlayers = [...room.players].sort((a, b) => {
    if (a.rank !== null && b.rank !== null) return a.rank - b.rank;
    if (a.rank !== null) return -1;
    if (b.rank !== null) return 1;
    return 0;
  });

  const statusText = diceVisual?.cancelled
    ? `${currentPlayer?.name ?? 'Player'} rolled three 6s — turn cancelled!`
    : room.turnPhase === 'awaiting_roll'
    ? isMyTurn
      ? 'Your Turn — Tap middle dice to roll'
      : `${currentPlayer?.name ?? 'Waiting'}'s turn to roll`
    : room.turnPhase === 'awaiting_move'
    ? isMyTurn
      ? `Rolled ${room.diceValue} — Tap a glowing token`
      : `${currentPlayer?.name ?? 'Player'} rolled ${room.diceValue}`
    : 'Resolving turn…';

  return (
    <main className="flex-1 min-h-0 flex flex-col items-center justify-center gap-1.5 px-0.5 py-1.5 sm:p-3 overflow-hidden">
      {/* Compact single-line turn cue */}
      {room.phase === 'playing' && (
        <div
          className="shrink-0 inline-flex items-center gap-2 px-3.5 py-1 rounded-full border border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 shadow-sm text-xs sm:text-sm font-semibold"
          style={
            activeMeta
              ? { borderColor: `${activeMeta.hex}88` }
              : undefined
          }
        >
          {activeMeta && (
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: activeMeta.hex }}
            />
          )}
          <span>{statusText}</span>
          {room.consecutiveSixes > 0 && (
            <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
              {room.consecutiveSixes}×6
            </span>
          )}
        </div>
      )}

      {/* Full-area Board (middle dice + name-side lives built into board) */}
      <section className="flex-1 min-h-0 w-full flex items-center justify-center">
        <HexagramBoard
          room={room}
          myPlayerId={myPlayerId}
          diceVisual={diceVisual}
          micOn={micOn}
          mutedPeerIds={mutedPeerIds}
          speakingIds={speakingIds}
          activeGiftsByPlayer={activeGiftsByPlayer}
          onToggleMic={onToggleMic}
          onToggleMutePeer={onToggleMutePeer}
          onSendGift={onSendGift}
          onRollDice={onRollDice}
          onMoveToken={onMoveToken}
        />
      </section>

      {/* Winner & Final Rankings Modal */}
      {room.phase === 'finished' && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl space-y-5 animate-float-in">
            <div className="text-center space-y-1.5">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-100 dark:bg-amber-500/20 text-amber-500 flex items-center justify-center">
                <Trophy className="w-8 h-8" />
              </div>
              <h2 className="text-2xl font-extrabold">Match Complete!</h2>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Final standings for room {room.code}
              </p>
            </div>

            <div className="space-y-2">
              {rankedPlayers.map((p, idx) => {
                const rank = p.rank ?? idx + 1;
                const meta = COLOR_META[p.color];
                return (
                  <div
                    key={p.id}
                    className={`flex items-center justify-between px-3.5 py-2.5 rounded-xl border ${
                      rank === 1
                        ? 'border-amber-300 dark:border-amber-500/40 bg-amber-50/70 dark:bg-amber-500/10'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <span className="w-6 text-center font-extrabold text-sm">
                        {rank === 1 ? (
                          <Medal className="w-5 h-5 text-amber-500 mx-auto" />
                        ) : (
                          `#${rank}`
                        )}
                      </span>
                      <span
                        className="w-3.5 h-3.5 rounded-full"
                        style={{ backgroundColor: meta.hex }}
                      />
                      <span className="font-semibold text-sm">{p.name}</span>
                    </div>
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      {meta.label}
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              {isHost ? (
                <button
                  type="button"
                  onClick={onPlayAgain}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-bold text-sm bg-indigo-600 hover:bg-indigo-500 text-white shadow-sm transition cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  Play Again
                </button>
              ) : (
                <div className="flex-1 rounded-xl border border-slate-200 dark:border-slate-800 px-4 py-3 text-center text-xs text-slate-500 dark:text-slate-400">
                  Waiting for host to start rematch…
                </div>
              )}
              <button
                type="button"
                onClick={onLeaveRoom}
                className="px-4 py-3 rounded-xl font-semibold text-sm border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
              >
                Leave
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
};
