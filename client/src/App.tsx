import { AlertCircle, X } from 'lucide-react';
import { useLudoSocket } from './hooks/useLudoSocket';
import { useVoiceChat } from './hooks/useVoiceChat';
import { useTheme } from './hooks/useTheme';
import { TopBar } from './components/TopBar';
import { HomeLanding } from './components/HomeLanding';
import { LobbyView } from './components/LobbyView';
import { GameView } from './components/GameView';

export function App() {
  const { theme, toggleTheme } = useTheme();
  const {
    socket,
    connected,
    room,
    myPlayerId,
    toast,
    showToast,
    dismissToast,
    diceVisual,
    activeGiftsByPlayer,
    createRoom,
    joinRoom,
    leaveRoom,
    selectColor,
    updateSettings,
    kickPlayer,
    startGame,
    rollDice,
    moveToken,
    playAgain,
    sendGift,
  } = useLudoSocket();

  const {
    micOn,
    mutedPeerIds,
    speakingIds,
    toggleMic,
    toggleMutePeer,
  } = useVoiceChat({
    socket,
    room,
    myPlayerId,
    onToast: showToast,
  });

  return (
    <div className="h-dvh flex flex-col bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 overflow-hidden">
      <TopBar
        connected={connected}
        roomCode={room?.code}
        micOn={micOn}
        onToggleMic={room ? toggleMic : undefined}
        theme={theme}
        onToggleTheme={toggleTheme}
        onLeaveRoom={room ? leaveRoom : undefined}
      />

      {toast && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 w-[min(92vw,420px)] animate-float-in">
          <div className="flex items-center justify-between gap-2 px-4 py-2.5 rounded-xl bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 shadow-lg text-sm font-medium">
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 text-amber-400 dark:text-amber-600 shrink-0" />
              <span className="truncate">{toast}</span>
            </div>
            <button
              type="button"
              onClick={dismissToast}
              aria-label="Dismiss notification"
              className="p-0.5 rounded hover:bg-white/10 dark:hover:bg-black/10 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {!room ? (
        <HomeLanding
          connected={connected}
          onCreateRoom={createRoom}
          onJoinRoom={joinRoom}
        />
      ) : room.phase === 'lobby' ? (
        <LobbyView
          room={room}
          myPlayerId={myPlayerId}
          micOn={micOn}
          mutedPeerIds={mutedPeerIds}
          speakingIds={speakingIds}
          onToggleMic={toggleMic}
          onToggleMutePeer={toggleMutePeer}
          onSelectColor={selectColor}
          onUpdateSettings={updateSettings}
          onKickPlayer={kickPlayer}
          onStartGame={startGame}
        />
      ) : (
        <GameView
          room={room}
          myPlayerId={myPlayerId}
          diceVisual={diceVisual}
          micOn={micOn}
          mutedPeerIds={mutedPeerIds}
          speakingIds={speakingIds}
          activeGiftsByPlayer={activeGiftsByPlayer}
          onToggleMic={toggleMic}
          onToggleMutePeer={toggleMutePeer}
          onSendGift={sendGift}
          onRollDice={rollDice}
          onMoveToken={moveToken}
          onPlayAgain={playAgain}
          onLeaveRoom={leaveRoom}
        />
      )}
    </div>
  );
}

export default App;
