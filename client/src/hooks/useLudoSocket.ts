import { useCallback, useEffect, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import {
  ClientToServerEvents,
  GiftStickerEvent,
  LastMoveEvent,
  PlayerColor,
  RoomActionResponse,
  RoomSettings,
  RoomState,
  ServerToClientEvents,
  StickerId,
} from '@ludo/shared';
import { soundEngine } from '../utils/sound';
import { getRoomCodeFromUrl } from '../utils/inviteLink';

const SERVER_URL = import.meta.env.VITE_SERVER_URL || undefined;

function getOrCreatePlayerToken(): string {
  const key = 'hexaludo_player_token';
  let token = sessionStorage.getItem(key);
  if (!token || token.length < 8) {
    token = crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    sessionStorage.setItem(key, token);
  }
  return token;
}

export interface DiceRollVisual {
  playerId: string;
  color: PlayerColor;
  value: number;
  rolling: boolean;
  cancelled: boolean;
}

export function useLudoSocket() {
  const socketRef = useRef<Socket<ServerToClientEvents, ClientToServerEvents> | null>(null);
  const playerTokenRef = useRef<string>(getOrCreatePlayerToken());

  const [connected, setConnected] = useState(false);
  const [room, setRoom] = useState<RoomState | null>(null);
  const [myPlayerId, setMyPlayerId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [diceVisual, setDiceVisual] = useState<DiceRollVisual | null>(null);
  const [lastMoveEvent, setLastMoveEvent] = useState<LastMoveEvent | null>(null);
  const [activeGiftsByPlayer, setActiveGiftsByPlayer] = useState<
    Record<string, GiftStickerEvent>
  >({});

  const activeRoomCodeRef = useRef<string | null>(
    sessionStorage.getItem('hexaludo_active_room')
  );
  const activeNameRef = useRef<string>(
    sessionStorage.getItem('hexaludo_display_name') || ''
  );

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    // Use direct WebSocket first when connecting to a separate production backend URL (cuts handshake latency),
    // and polling-first when going through Vite's local dev proxy.
    const transports: Array<'websocket' | 'polling'> = SERVER_URL
      ? ['websocket', 'polling']
      : ['polling', 'websocket'];

    const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io(SERVER_URL, {
      transports,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 600,
      reconnectionDelayMax: 4000,
      timeout: 20000,
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setConnected(true);
      // Automatic reconnect attempt if we were in this room in the current tab
      const savedCode = activeRoomCodeRef.current;
      const savedName = activeNameRef.current;
      const urlCode = getRoomCodeFromUrl();
      if (savedCode && savedName && (!urlCode || urlCode === savedCode)) {
        socket.emit(
          'room:join',
          {
            code: savedCode,
            playerName: savedName,
            playerToken: playerTokenRef.current,
          },
          (res) => {
            if (res.ok && res.room && res.playerId) {
              setRoom(res.room);
              setMyPlayerId(res.playerId);
            } else {
              // Saved room expired or no longer valid
              sessionStorage.removeItem('hexaludo_active_room');
              activeRoomCodeRef.current = null;
            }
          }
        );
      }
    });

    socket.on('disconnect', () => {
      setConnected(false);
    });

    socket.on('room:state', (nextState) => {
      setRoom((prev) => {
        if (prev && nextState.seq < prev.seq) return prev;
        return nextState;
      });
      if (nextState.phase === 'finished') {
        soundEngine.playWin();
      }
    });

    socket.on('game:dice_rolled', (payload) => {
      soundEngine.playDice();
      setDiceVisual({
        playerId: payload.playerId,
        color: payload.color,
        value: payload.value,
        rolling: true,
        cancelled: payload.cancelled,
      });
      setTimeout(() => {
        setDiceVisual((curr) =>
          curr && curr.playerId === payload.playerId && curr.value === payload.value
            ? { ...curr, rolling: false }
            : curr
        );
      }, 420);
    });

    socket.on('game:token_moved', (event) => {
      setLastMoveEvent(event);
      if (event.capturedTokens.length > 0) {
        setTimeout(() => soundEngine.playCapture(), 220);
      } else if (event.reachedHome) {
        setTimeout(() => soundEngine.playHome(), 220);
      }
    });

    socket.on('room:kicked', ({ reason }) => {
      sessionStorage.removeItem('hexaludo_active_room');
      activeRoomCodeRef.current = null;
      setRoom(null);
      setMyPlayerId(null);
      showToast(reason);
    });

    socket.on('room:auto_exited', ({ reason }) => {
      sessionStorage.removeItem('hexaludo_active_room');
      activeRoomCodeRef.current = null;
      setRoom(null);
      setMyPlayerId(null);
      showToast(reason);
    });

    socket.on('room:closed', ({ reason }) => {
      sessionStorage.removeItem('hexaludo_active_room');
      activeRoomCodeRef.current = null;
      setRoom(null);
      setMyPlayerId(null);
      showToast(reason);
    });

    socket.on('error:toast', ({ message }) => {
      showToast(message);
    });

    socket.on('gift:received', (event) => {
      soundEngine.playGift();
      setActiveGiftsByPlayer((prev) => ({
        ...prev,
        [event.targetPlayerId]: event,
      }));
      setTimeout(() => {
        setActiveGiftsByPlayer((prev) => {
          if (prev[event.targetPlayerId]?.id !== event.id) return prev;
          const next = { ...prev };
          delete next[event.targetPlayerId];
          return next;
        });
      }, 3200);
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [showToast]);

  const createRoom = useCallback(
    (playerName: string): Promise<RoomActionResponse> => {
      return new Promise((resolve) => {
        const socket = socketRef.current;
        if (!socket || !socket.connected) {
          resolve({ ok: false, error: 'Not connected to server yet.' });
          return;
        }
        const trimmed = playerName.trim();
        sessionStorage.setItem('hexaludo_display_name', trimmed);
        activeNameRef.current = trimmed;

        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve({ ok: false, error: 'Server timed out. Please try again.' });
          }
        }, 6000);

        socket.emit(
          'room:create',
          { playerName: trimmed, playerToken: playerTokenRef.current },
          (res) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (res.ok && res.room && res.playerId && res.code) {
              sessionStorage.setItem('hexaludo_active_room', res.code);
              activeRoomCodeRef.current = res.code;
              setRoom(res.room);
              setMyPlayerId(res.playerId);
              const url = new URL(window.location.href);
              url.searchParams.set('room', res.code);
              window.history.replaceState({}, '', url.toString());
            }
            resolve(res);
          }
        );
      });
    },
    []
  );

  const joinRoom = useCallback(
    (code: string, playerName: string): Promise<RoomActionResponse> => {
      return new Promise((resolve) => {
        const socket = socketRef.current;
        if (!socket || !socket.connected) {
          resolve({ ok: false, error: 'Not connected to server yet.' });
          return;
        }
        const trimmedName = playerName.trim();
        const normalizedCode = code.trim().toUpperCase();
        sessionStorage.setItem('hexaludo_display_name', trimmedName);
        activeNameRef.current = trimmedName;

        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve({ ok: false, error: 'Server timed out. Please try again.' });
          }
        }, 6000);

        socket.emit(
          'room:join',
          {
            code: normalizedCode,
            playerName: trimmedName,
            playerToken: playerTokenRef.current,
          },
          (res) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (res.ok && res.room && res.playerId && res.code) {
              sessionStorage.setItem('hexaludo_active_room', res.code);
              activeRoomCodeRef.current = res.code;
              setRoom(res.room);
              setMyPlayerId(res.playerId);
              const url = new URL(window.location.href);
              url.searchParams.set('room', res.code);
              window.history.replaceState({}, '', url.toString());
            }
            resolve(res);
          }
        );
      });
    },
    []
  );

  const leaveRoom = useCallback(() => {
    const socket = socketRef.current;
    sessionStorage.removeItem('hexaludo_active_room');
    activeRoomCodeRef.current = null;
    const url = new URL(window.location.href);
    url.searchParams.delete('room');
    window.history.replaceState({}, '', url.pathname);
    setRoom(null);
    setMyPlayerId(null);
    setDiceVisual(null);
    setLastMoveEvent(null);
    socket?.emit('room:leave');
  }, []);

  const selectColor = useCallback((color: PlayerColor) => {
    socketRef.current?.emit('room:select_color', { color }, (res) => {
      if (!res.ok && res.error) showToast(res.error);
    });
  }, [showToast]);

  const updateSettings = useCallback((patch: Partial<RoomSettings>) => {
    socketRef.current?.emit('room:update_settings', patch, (res) => {
      if (!res.ok && res.error) showToast(res.error);
    });
  }, [showToast]);

  const kickPlayer = useCallback((targetPlayerId: string) => {
    socketRef.current?.emit('room:kick', { targetPlayerId }, (res) => {
      if (!res.ok && res.error) showToast(res.error);
    });
  }, [showToast]);

  const startGame = useCallback(() => {
    socketRef.current?.emit('game:start', (res) => {
      if (!res.ok && res.error) showToast(res.error);
    });
  }, [showToast]);

  const rollDice = useCallback(() => {
    const curr = room;
    if (curr && curr.currentTurnPlayerId && curr.turnPhase === 'awaiting_roll') {
      const active = curr.players.find((p) => p.id === curr.currentTurnPlayerId);
      if (active) {
        setDiceVisual((prev) => ({
          playerId: active.id,
          color: active.color,
          value: prev?.value ?? 6,
          rolling: true,
          cancelled: false,
        }));
      }
    }
    socketRef.current?.emit('game:roll_dice', (res) => {
      if (!res.ok) {
        setDiceVisual((prev) => (prev ? { ...prev, rolling: false } : null));
        if (res.error) showToast(res.error);
      }
    });
  }, [room, showToast]);

  const moveToken = useCallback((tokenIndex: number) => {
    socketRef.current?.emit('game:move_token', { tokenIndex }, (res) => {
      if (!res.ok && res.error) showToast(res.error);
    });
  }, [showToast]);

  const playAgain = useCallback(() => {
    socketRef.current?.emit('game:play_again', (res) => {
      if (!res.ok && res.error) showToast(res.error);
    });
  }, [showToast]);

  const sendGift = useCallback(
    (targetPlayerId: string, stickerId: StickerId) => {
      socketRef.current?.emit('gift:send', { targetPlayerId, stickerId }, (res) => {
        if (!res.ok && res.error) showToast(res.error);
      });
    },
    [showToast]
  );

  return {
    socket: socketRef.current,
    connected,
    room,
    myPlayerId,
    toast,
    showToast,
    dismissToast: () => setToast(null),
    diceVisual,
    lastMoveEvent,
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
  };
}
