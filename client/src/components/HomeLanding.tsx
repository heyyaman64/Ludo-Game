import React, { useEffect, useState } from 'react';
import { ArrowRight, Play, Plus, ShieldCheck, Sparkles, Users } from 'lucide-react';
import { RoomActionResponse } from '@ludo/shared';
import { getRoomCodeFromUrl } from '../utils/inviteLink';

interface HomeLandingProps {
  connected: boolean;
  onCreateRoom: (name: string) => Promise<RoomActionResponse>;
  onJoinRoom: (code: string, name: string) => Promise<RoomActionResponse>;
}

export const HomeLanding: React.FC<HomeLandingProps> = ({
  connected,
  onCreateRoom,
  onJoinRoom,
}) => {
  const [displayName, setDisplayName] = useState<string>(
    () => sessionStorage.getItem('hexaludo_display_name') || ''
  );
  const [invitedCode, setInvitedCode] = useState<string>(() => getRoomCodeFromUrl());
  const [roomCode, setRoomCode] = useState<string>(() => getRoomCodeFromUrl());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
  }, [displayName, roomCode]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) {
      setError('Enter a display name first.');
      return;
    }
    setBusy(true);
    const res = await onCreateRoom(displayName);
    setBusy(false);
    if (!res.ok) setError(res.error || 'Could not create room.');
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetCode = (invitedCode || roomCode).trim();
    if (targetCode.length !== 5) {
      setError('Enter the 5-character room code.');
      return;
    }
    const nameToUse =
      displayName.trim() ||
      (invitedCode
        ? `Guest-${Math.floor(1000 + Math.random() * 9000)}`
        : '');
    if (!nameToUse) {
      setError('Enter a display name first.');
      return;
    }
    setBusy(true);
    const res = await onJoinRoom(targetCode, nameToUse);
    setBusy(false);
    if (!res.ok) setError(res.error || 'Could not join room.');
  };

  const hasInviteCode = invitedCode.length === 5;

  return (
    <main className="flex-1 overflow-y-auto px-4 py-6 sm:py-10 flex items-center justify-center">
      <div className="w-full max-w-md space-y-5 animate-float-in">
        {/* Hero */}
        <div className="text-center space-y-2">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-500/30">
            <Sparkles className="w-3.5 h-3.5" />
            2–6 Players • No Login • Ad-Free
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight">
            Gossip Central
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Create a private 5-character room, share the link, and play real-time Ludo with friends.
          </p>
        </div>

        {/* Main Card */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-lg space-y-5">
          <div>
            <label
              htmlFor="display-name"
              className="block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5"
            >
              Display Name
            </label>
            <input
              id="display-name"
              type="text"
              maxLength={20}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g. Aman"
              autoComplete="nickname"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-base focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl px-3.5 py-2.5 text-sm font-medium bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300 border border-rose-200 dark:border-rose-500/30"
            >
              {error}
            </div>
          )}

          {hasInviteCode ? (
            <form onSubmit={handleJoin} className="space-y-4">
              <div className="rounded-xl bg-indigo-50/80 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/30 px-3.5 py-2.5 flex items-center justify-between">
                <span className="text-xs font-semibold text-indigo-700 dark:text-indigo-300">
                  Invited to Room
                </span>
                <span className="font-mono text-base font-extrabold tracking-widest text-indigo-700 dark:text-indigo-300">
                  {invitedCode}
                </span>
              </div>

              <button
                type="submit"
                disabled={busy || !connected}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-3.5 rounded-xl font-bold text-base bg-indigo-600 hover:bg-indigo-500 text-white shadow-md transition cursor-pointer disabled:opacity-50"
              >
                <Play className="w-4 h-4 fill-current" />
                {busy ? 'Joining…' : 'Join & Play'}
              </button>

              <p className="text-[11px] text-center text-slate-500 dark:text-slate-400">
                Leave name blank to join as a guest, or{' '}
                <button
                  type="button"
                  onClick={() => {
                    setInvitedCode('');
                    setRoomCode('');
                    window.history.replaceState({}, '', '/');
                  }}
                  className="underline hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  create a new room
                </button>
              </p>
            </form>
          ) : (
            <>
              {/* Join by Code */}
              <form onSubmit={handleJoin} className="space-y-2.5">
                <label
                  htmlFor="room-code"
                  className="block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400"
                >
                  Join with Room Code
                </label>
                <div className="flex gap-2">
                  <input
                    id="room-code"
                    type="text"
                    maxLength={5}
                    value={roomCode}
                    onChange={(e) =>
                      setRoomCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))
                    }
                    placeholder="ABCDE"
                    className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-base font-bold tracking-widest uppercase focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <button
                    type="submit"
                    disabled={busy || !connected}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl font-semibold text-sm transition cursor-pointer disabled:opacity-50 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90"
                  >
                    Join
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </form>

              <div className="relative flex items-center py-1">
                <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
                <span className="shrink mx-3 text-xs font-medium text-slate-400 uppercase">
                  or
                </span>
                <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
              </div>

              <button
                type="button"
                onClick={handleCreate}
                disabled={busy || !connected}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-semibold text-sm transition cursor-pointer disabled:opacity-50 bg-indigo-600 hover:bg-indigo-500 text-white shadow-sm"
              >
                <Plus className="w-4 h-4" />
                Create New Room
              </button>
            </>
          )}
        </div>

        {/* Highlights */}
        <div className="grid grid-cols-2 gap-3 text-xs text-slate-600 dark:text-slate-400">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-slate-900/60 p-3 flex items-start gap-2">
            <Users className="w-4 h-4 text-indigo-500 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-slate-800 dark:text-slate-200">
                2, 4, 5 &amp; 6P Boards
              </p>
              <p>Board automatically adapts to your player count.</p>
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-slate-900/60 p-3 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-slate-800 dark:text-slate-200">
                Fair & Reconnectable
              </p>
              <p>Server-validated dice & 60s seat protection.</p>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
};
