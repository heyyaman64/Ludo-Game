import React, { useEffect, useState } from 'react';
import { Check, Download, Link2, LogOut, Mic, MicOff, Moon, Sun, Volume2, VolumeX, Wifi, WifiOff } from 'lucide-react';
import { Theme } from '../hooks/useTheme';
import { soundEngine } from '../utils/sound';
import { getInviteUrl } from '../utils/inviteLink';

interface TopBarProps {
  connected: boolean;
  roomCode?: string;
  micOn?: boolean;
  onToggleMic?: () => void;
  theme: Theme;
  onToggleTheme: () => void;
  onLeaveRoom?: () => void;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export const TopBar: React.FC<TopBarProps> = ({
  connected,
  roomCode,
  micOn = false,
  onToggleMic,
  theme,
  onToggleTheme,
  onLeaveRoom,
}) => {
  const [muted, setMuted] = useState(() => soundEngine.isMuted());
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const copyRoomLink = async () => {
    if (!roomCode) return;
    await navigator.clipboard.writeText(getInviteUrl(roomCode));
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 1800);
  };

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const toggleMute = () => {
    const next = !muted;
    soundEngine.setMuted(next);
    setMuted(next);
  };

  const handleInstall = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  };

  return (
    <header className="shrink-0 h-14 px-3 sm:px-5 border-b border-slate-200 dark:border-slate-800 bg-white/85 dark:bg-slate-900/85 backdrop-blur flex items-center justify-between gap-2">
      <div className="flex items-center gap-2.5 min-w-0">
        <img src="/icon.svg" alt="" className="w-8 h-8 rounded-lg shrink-0" />
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-bold tracking-tight text-base sm:text-lg truncate">
              Gossip Central
            </span>
            {roomCode && (
              <>
                <span className="text-xs font-mono font-bold px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/30">
                  {roomCode}
                </span>
                <button
                  type="button"
                  onClick={copyRoomLink}
                  title="Copy invite link"
                  aria-label="Copy invite link"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium text-indigo-600 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 transition cursor-pointer"
                >
                  {copiedLink ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                      <span className="hidden sm:inline text-emerald-600 dark:text-emerald-400">Copied</span>
                    </>
                  ) : (
                    <>
                      <Link2 className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Invite</span>
                    </>
                  )}
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-1.5 sm:gap-2">
        {/* Connection status */}
        <span
          title={connected ? 'Connected to server' : 'Reconnecting…'}
          className={`inline-flex items-center gap-1 text-xs font-medium px-2 py-1 rounded-full ${
            connected
              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
              : 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
          }`}
        >
          {connected ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
          <span className="hidden sm:inline">{connected ? 'Live' : 'Reconnecting'}</span>
        </span>

        {installPrompt && (
          <button
            type="button"
            onClick={handleInstall}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-500 transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Install</span>
          </button>
        )}

        {roomCode && onToggleMic && (
          <button
            type="button"
            onClick={onToggleMic}
            aria-label={micOn ? 'Turn microphone off' : 'Turn microphone on'}
            title={micOn ? 'Mic On (click to turn off)' : 'Mic Off (click to talk)'}
            className={`p-2 rounded-lg transition cursor-pointer ${
              micOn
                ? 'bg-emerald-500 text-white hover:bg-emerald-600 shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {micOn ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
          </button>
        )}

        <button
          type="button"
          onClick={toggleMute}
          aria-label={muted ? 'Unmute sounds' : 'Mute sounds'}
          title={muted ? 'Unmute sounds' : 'Mute sounds'}
          className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
        >
          {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
        </button>

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
          className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>

        {roomCode && onLeaveRoom && (
          <button
            type="button"
            onClick={onLeaveRoom}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span className="hidden sm:inline">Leave</span>
          </button>
        )}
      </div>
    </header>
  );
};
