import React, { useState } from 'react';
import {
  Check,
  Copy,
  Crown,
  Link2,
  Mic,
  MicOff,
  Play,
  Settings2,
  Share2,
  UserX,
  VolumeX,
  WifiOff,
} from 'lucide-react';
import { getInviteUrl } from '../utils/inviteLink';
import {
  COLOR_META,
  PLAYER_COLORS,
  PlayerColor,
  RoomSettings,
  RoomState,
} from '@ludo/shared';

interface LobbyViewProps {
  room: RoomState;
  myPlayerId: string | null;
  micOn: boolean;
  mutedPeerIds: Set<string>;
  speakingIds: Set<string>;
  onToggleMic: () => void;
  onToggleMutePeer: (peerId: string) => void;
  onSelectColor: (color: PlayerColor) => void;
  onUpdateSettings: (patch: Partial<RoomSettings>) => void;
  onKickPlayer: (targetId: string) => void;
  onStartGame: () => void;
}

export const LobbyView: React.FC<LobbyViewProps> = ({
  room,
  myPlayerId,
  micOn,
  mutedPeerIds,
  speakingIds,
  onToggleMic,
  onToggleMutePeer,
  onSelectColor,
  onUpdateSettings,
  onKickPlayer,
  onStartGame,
}) => {
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const me = room.players.find((p) => p.id === myPlayerId);
  const isHost = Boolean(me?.isHost);
  const canStart = isHost && room.players.length >= 2;

  const inviteUrl = getInviteUrl(room.code);

  const copyCode = async () => {
    await navigator.clipboard.writeText(room.code);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1800);
  };

  const copyInviteLinkOnly = async () => {
    await navigator.clipboard.writeText(inviteUrl);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 1800);
  };

  const shareInviteLink = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Join my Gossip Central room!',
          text: `Click to join room ${room.code} and play Ludo:`,
          url: inviteUrl,
        });
        return;
      } catch {
        // User cancelled or share unsupported; fall back to clipboard
      }
    }
    await copyInviteLinkOnly();
  };

  return (
    <main className="flex-1 overflow-y-auto px-4 py-5 sm:py-8">
      <div className="max-w-3xl mx-auto grid grid-cols-1 md:grid-cols-12 gap-5 animate-float-in">
        {/* Left Column: Invite + Players */}
        <div className="md:col-span-7 space-y-4">
          {/* Invite Card */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-sm space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Room Code
                </p>
                <div className="flex items-center gap-2 mt-0.5">
                  <span className="text-2xl sm:text-3xl font-mono font-extrabold tracking-widest">
                    {room.code}
                  </span>
                  <button
                    type="button"
                    onClick={copyCode}
                    className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
                    title="Copy room code"
                  >
                    {copiedCode ? (
                      <Check className="w-4 h-4 text-emerald-500" />
                    ) : (
                      <Copy className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={copyInviteLinkOnly}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-semibold border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
                >
                  {copiedLink ? (
                    <>
                      <Check className="w-4 h-4 text-emerald-500" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Link2 className="w-4 h-4" />
                      Copy Link
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={shareInviteLink}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-500 transition cursor-pointer"
                >
                  <Share2 className="w-4 h-4" />
                  Share
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <span className="text-xs font-mono text-slate-600 dark:text-slate-400 truncate flex-1 select-all">
                {inviteUrl}
              </span>
              <span className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400 shrink-0">
                1-click join link
              </span>
            </div>
          </div>

          {/* Players List */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-base">
                Players ({room.players.length}/{room.settings.maxPlayers})
              </h2>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                2–6 players supported
              </span>
            </div>

            <div className="space-y-2">
              {room.players.map((p) => {
                const meta = COLOR_META[p.color];
                const isSelf = p.id === myPlayerId;
                return (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-4 h-4 rounded-full shrink-0 ring-2 ring-white dark:ring-slate-900 shadow-sm"
                        style={{ backgroundColor: meta.hex }}
                      />
                      <span className="font-semibold text-sm truncate">
                        {p.name}
                        {isSelf && (
                          <span className="ml-1.5 text-xs font-normal text-slate-500 dark:text-slate-400">
                            (you)
                          </span>
                        )}
                      </span>
                      <button
                        type="button"
                        onClick={isSelf ? onToggleMic : () => onToggleMutePeer(p.id)}
                        title={
                          isSelf
                            ? micOn
                              ? 'Turn mic off'
                              : 'Turn mic on'
                            : mutedPeerIds.has(p.id)
                            ? `Unmute ${p.name}`
                            : `Mute ${p.name}`
                        }
                        className={`p-1 rounded-full transition cursor-pointer ${
                          isSelf
                            ? micOn
                              ? speakingIds.has(p.id)
                                ? 'bg-emerald-500 text-white ring-2 ring-emerald-300'
                                : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                            : mutedPeerIds.has(p.id)
                            ? 'bg-rose-500/15 text-rose-500'
                            : p.micOn
                            ? speakingIds.has(p.id)
                              ? 'bg-emerald-500 text-white ring-2 ring-emerald-300'
                              : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                        }`}
                      >
                        {isSelf ? (
                          micOn ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />
                        ) : mutedPeerIds.has(p.id) ? (
                          <VolumeX className="w-3.5 h-3.5" />
                        ) : p.micOn ? (
                          <Mic className="w-3.5 h-3.5" />
                        ) : (
                          <MicOff className="w-3.5 h-3.5" />
                        )}
                      </button>
                      {p.isHost && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                          <Crown className="w-3 h-3" />
                          Host
                        </span>
                      )}
                      {!p.connected && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          <WifiOff className="w-3 h-3" />
                          Reconnecting
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        {meta.label}
                      </span>
                      {isHost && !isSelf && (
                        <button
                          type="button"
                          onClick={() => onKickPlayer(p.id)}
                          title={`Kick ${p.name}`}
                          className="p-1.5 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/15 transition cursor-pointer"
                        >
                          <UserX className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right Column: Color Picker + Settings + Start */}
        <div className="md:col-span-5 space-y-4">
          {/* Color Picker */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-sm space-y-3">
            <h2 className="font-bold text-base">Choose Your Color</h2>
            <div className="grid grid-cols-3 gap-2">
              {PLAYER_COLORS.map((color) => {
                const meta = COLOR_META[color];
                const owner = room.players.find((p) => p.color === color);
                const isMine = owner?.id === myPlayerId;
                const takenByOther = Boolean(owner && !isMine);

                return (
                  <button
                    key={color}
                    type="button"
                    disabled={takenByOther}
                    onClick={() => onSelectColor(color)}
                    className={`flex flex-col items-center gap-1.5 p-2.5 rounded-xl border text-xs font-semibold transition ${
                      isMine
                        ? 'border-slate-900 dark:border-white bg-slate-100 dark:bg-slate-800 shadow-sm'
                        : takenByOther
                        ? 'border-slate-200 dark:border-slate-800 opacity-45 cursor-not-allowed'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer'
                    }`}
                  >
                    <span
                      className="w-7 h-7 rounded-full flex items-center justify-center shadow-sm border-2 border-white dark:border-slate-900"
                      style={{ backgroundColor: meta.hex }}
                    >
                      {isMine && <Check className="w-4 h-4" style={{ color: meta.contrastText }} />}
                    </span>
                    <span className="truncate max-w-full">
                      {takenByOther ? owner?.name : meta.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Room Rules / Settings */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-sm space-y-4">
            <div className="flex items-center gap-2">
              <Settings2 className="w-4 h-4 text-slate-500" />
              <h2 className="font-bold text-base">Game Rules</h2>
            </div>

            <div className="space-y-3 text-sm">
              {/* Board Format (2, 4, 5, 6 players) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-slate-600 dark:text-slate-300">Board Format</span>
                  <span className="text-xs text-slate-400">
                    {room.players.length === 2 && room.settings.maxPlayers > 2
                      ? 'Auto-uses 2P board if 2 start'
                      : null}
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {[2, 4, 5, 6].map((n) => {
                    const disabled = !isHost || n < room.players.length;
                    const active = room.settings.maxPlayers === n;
                    return (
                      <button
                        key={n}
                        type="button"
                        disabled={disabled}
                        onClick={() => onUpdateSettings({ maxPlayers: n })}
                        className={`py-1.5 rounded-lg border text-xs font-bold transition ${
                          active
                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                            : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                        } disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer`}
                      >
                        {n}P
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Turn Timer */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600 dark:text-slate-300">Turn Timer</span>
                <select
                  disabled={!isHost}
                  value={room.settings.turnTimerSeconds}
                  onChange={(e) =>
                    onUpdateSettings({ turnTimerSeconds: Number(e.target.value) })
                  }
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-medium disabled:opacity-60"
                >
                  {[15, 30, 45, 60].map((sec) => (
                    <option key={sec} value={sec}>
                      {sec} seconds
                    </option>
                  ))}
                </select>
              </div>

              {/* Bonus turn toggle */}
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <span className="text-slate-600 dark:text-slate-300">
                  Bonus turn on capture / home
                </span>
                <input
                  type="checkbox"
                  disabled={!isHost}
                  checked={room.settings.bonusTurnOnCaptureOrHome}
                  onChange={(e) =>
                    onUpdateSettings({
                      bonusTurnOnCaptureOrHome: e.target.checked,
                    })
                  }
                  className="w-4 h-4 accent-indigo-600 rounded disabled:opacity-60"
                />
              </label>
            </div>
          </div>

          {/* Start button */}
          {isHost ? (
            <button
              type="button"
              disabled={!canStart}
              onClick={onStartGame}
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-3.5 rounded-2xl font-bold text-base bg-indigo-600 hover:bg-indigo-500 text-white shadow-md transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Play className="w-5 h-5 fill-current" />
              {room.players.length < 2
                ? 'Waiting for at least 2 players…'
                : 'Start Game'}
            </button>
          ) : (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-900/60 px-4 py-3 text-center text-sm text-slate-600 dark:text-slate-400">
              Waiting for the host to start the game…
            </div>
          )}
        </div>
      </div>
    </main>
  );
};
