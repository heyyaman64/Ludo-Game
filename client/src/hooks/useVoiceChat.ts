import { useCallback, useEffect, useRef, useState } from 'react';
import { Socket } from 'socket.io-client';
import {
  ClientToServerEvents,
  RoomState,
  ServerToClientEvents,
  VoiceSignalData,
} from '@ludo/shared';

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

interface PeerEntry {
  pc: RTCPeerConnection;
  makingOffer: boolean;
  ignoreOffer: boolean;
  sender: RTCRtpSender | null;
  pendingIce: RTCIceCandidateInit[];
}

interface UseVoiceChatOptions {
  socket: Socket<ServerToClientEvents, ClientToServerEvents> | null;
  room: RoomState | null;
  myPlayerId: string | null;
  onToast: (msg: string) => void;
}

export function useVoiceChat({
  socket,
  room,
  myPlayerId,
  onToast,
}: UseVoiceChatOptions) {
  const [micOn, setMicOn] = useState(false);
  const [mutedPeerIds, setMutedPeerIds] = useState<Set<string>>(() => new Set());
  const [speakingIds, setSpeakingIds] = useState<Set<string>>(() => new Set());
  const [streamEpoch, setStreamEpoch] = useState(0);

  const localStreamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef<Map<string, PeerEntry>>(new Map());
  const audioElsRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const remoteStreamsRef = useRef<Map<string, MediaStream>>(new Map());
  const mutedRef = useRef<Set<string>>(mutedPeerIds);
  mutedRef.current = mutedPeerIds;

  const myPlayerIdRef = useRef<string | null>(myPlayerId);
  myPlayerIdRef.current = myPlayerId;

  const socketRef = useRef(socket);
  socketRef.current = socket;

  const cleanupPeer = useCallback((peerId: string) => {
    const entry = peersRef.current.get(peerId);
    if (entry) {
      entry.pc.onicecandidate = null;
      entry.pc.ontrack = null;
      entry.pc.onnegotiationneeded = null;
      entry.pc.close();
      peersRef.current.delete(peerId);
    }
    const audio = audioElsRef.current.get(peerId);
    if (audio) {
      audio.srcObject = null;
      audio.remove();
      audioElsRef.current.delete(peerId);
    }
    remoteStreamsRef.current.delete(peerId);
    setStreamEpoch((n) => n + 1);
  }, []);

  const cleanupAllPeers = useCallback(() => {
    for (const peerId of Array.from(peersRef.current.keys())) {
      cleanupPeer(peerId);
    }
  }, [cleanupPeer]);

  const stopLocalMic = useCallback(() => {
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    for (const entry of peersRef.current.values()) {
      if (entry.sender) {
        void entry.sender.replaceTrack(null).catch(() => {});
      }
    }
    setMicOn(false);
    socketRef.current?.emit('voice:set_state', { enabled: false });
  }, []);

  const getOrCreatePeer = useCallback(
    (peerId: string): PeerEntry => {
      const existing = peersRef.current.get(peerId);
      if (existing) return existing;

      const pc = new RTCPeerConnection(RTC_CONFIG);
      const entry: PeerEntry = {
        pc,
        makingOffer: false,
        ignoreOffer: false,
        sender: null,
        pendingIce: [],
      };
      peersRef.current.set(peerId, entry);

      // Attach local audio track if mic is currently active, otherwise keep a recvonly transceiver
      const stream = localStreamRef.current;
      if (stream) {
        const track = stream.getAudioTracks()[0];
        if (track) {
          entry.sender = pc.addTrack(track, stream);
        }
      } else {
        const transceiver = pc.addTransceiver('audio', { direction: 'recvonly' });
        entry.sender = transceiver.sender;
      }

      pc.onicecandidate = (ev) => {
        if (ev.candidate && socketRef.current) {
          socketRef.current.emit('voice:signal', {
            targetPlayerId: peerId,
            signal: {
              type: 'ice',
              candidate: ev.candidate.toJSON(),
            },
          });
        }
      };

      pc.ontrack = (ev) => {
        const remoteStream = ev.streams[0] ?? new MediaStream([ev.track]);
        remoteStreamsRef.current.set(peerId, remoteStream);
        setStreamEpoch((n) => n + 1);

        let audio = audioElsRef.current.get(peerId);
        if (!audio) {
          audio = document.createElement('audio');
          audio.autoplay = true;
          audio.setAttribute('playsinline', 'true');
          audio.style.display = 'none';
          document.body.appendChild(audio);
          audioElsRef.current.set(peerId, audio);
        }
        audio.srcObject = remoteStream;
        audio.muted = mutedRef.current.has(peerId);
        void audio.play().catch(() => {});
      };

      pc.onnegotiationneeded = async () => {
        try {
          entry.makingOffer = true;
          await pc.setLocalDescription();
          if (pc.localDescription && socketRef.current) {
            socketRef.current.emit('voice:signal', {
              targetPlayerId: peerId,
              signal: {
                type: 'offer',
                sdp: {
                  type: pc.localDescription.type,
                  sdp: pc.localDescription.sdp,
                },
              },
            });
          }
        } catch {
          // Ignore transient negotiation errors
        } finally {
          entry.makingOffer = false;
        }
      };

      return entry;
    },
    []
  );

  const voiceRosterKey = room
    ? room.players
        .map((p) => `${p.id}:${p.connected ? 1 : 0}:${p.micOn ? 1 : 0}`)
        .join('|')
    : '';
  const hasRoom = Boolean(room);

  // Sync peer connections only when membership, connection, or mic state changes
  useEffect(() => {
    if (!hasRoom || !myPlayerId || !voiceRosterKey) {
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => t.stop());
        localStreamRef.current = null;
      }
      setMicOn(false);
      cleanupAllPeers();
      return;
    }

    const parsed = voiceRosterKey.split('|').map((row) => {
      const [id, conn, mic] = row.split(':');
      return { id, connected: conn === '1', micOn: mic === '1' };
    });

    const otherConnected = parsed.filter((p) => p.id !== myPlayerId && p.connected);
    const activeIds = new Set(otherConnected.map((p) => p.id));

    // Close connections for peers who left or disconnected
    for (const existingId of Array.from(peersRef.current.keys())) {
      if (!activeIds.has(existingId)) {
        cleanupPeer(existingId);
      }
    }

    const anyVoiceActive = micOn || otherConnected.some((p) => p.micOn);
    if (!anyVoiceActive) {
      cleanupAllPeers();
      return;
    }

    // Create peer connections for connected peers; deterministic initiator if mic is on
    for (const other of otherConnected) {
      const hasPeer = peersRef.current.has(other.id);
      if (!hasPeer && (micOn || (other.micOn && myPlayerId < other.id))) {
        getOrCreatePeer(other.id);
      }
    }
  }, [hasRoom, voiceRosterKey, myPlayerId, micOn, cleanupAllPeers, cleanupPeer, getOrCreatePeer]);

  // Handle incoming WebRTC signaling messages
  useEffect(() => {
    if (!socket) return;

    const handleSignal = async ({
      fromPlayerId,
      signal,
    }: {
      fromPlayerId: string;
      signal: VoiceSignalData;
    }) => {
      const myId = myPlayerIdRef.current;
      if (!myId) return;

      const entry = getOrCreatePeer(fromPlayerId);
      const pc = entry.pc;
      const polite = myId > fromPlayerId;

      try {
        if (signal.type === 'offer' && signal.sdp) {
          const offerCollision =
            entry.makingOffer || pc.signalingState !== 'stable';
          entry.ignoreOffer = !polite && offerCollision;
          if (entry.ignoreOffer) return;

          await pc.setRemoteDescription(signal.sdp as RTCSessionDescriptionInit);
          for (const c of entry.pendingIce.splice(0)) {
            await pc.addIceCandidate(c).catch(() => {});
          }

          await pc.setLocalDescription();
          if (pc.localDescription) {
            socket.emit('voice:signal', {
              targetPlayerId: fromPlayerId,
              signal: {
                type: 'answer',
                sdp: {
                  type: pc.localDescription.type,
                  sdp: pc.localDescription.sdp,
                },
              },
            });
          }
        } else if (signal.type === 'answer' && signal.sdp) {
          if (pc.signalingState === 'have-local-offer') {
            await pc.setRemoteDescription(signal.sdp as RTCSessionDescriptionInit);
            for (const c of entry.pendingIce.splice(0)) {
              await pc.addIceCandidate(c).catch(() => {});
            }
          }
        } else if (signal.type === 'ice' && signal.candidate) {
          if (pc.remoteDescription) {
            await pc.addIceCandidate(signal.candidate).catch(() => {});
          } else {
            entry.pendingIce.push(signal.candidate);
          }
        }
      } catch {
        // Ignore transient signaling race
      }
    };

    socket.on('voice:signal', handleSignal);
    return () => {
      socket.off('voice:signal', handleSignal);
    };
  }, [socket, getOrCreatePeer]);

  // Lightweight audio level polling for speaking indicators
  useEffect(() => {
    const hasAnyStream = Boolean(localStreamRef.current) || remoteStreamsRef.current.size > 0;
    if (!hasRoom || !hasAnyStream) {
      setSpeakingIds(new Set());
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const analysers = new Map<
      string,
      { analyser: AnalyserNode; source: MediaStreamAudioSourceNode; data: Uint8Array<ArrayBuffer> }
    >();

    const attachAnalyser = (id: string, stream: MediaStream) => {
      try {
        if (stream.getAudioTracks().length === 0) return;
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        analysers.set(id, {
          analyser,
          source,
          data: new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount)),
        });
      } catch {
        // Ignore stream source error
      }
    };

    if (myPlayerId && localStreamRef.current && micOn) {
      attachAnalyser(myPlayerId, localStreamRef.current);
    }
    for (const [peerId, stream] of remoteStreamsRef.current.entries()) {
      if (!mutedRef.current.has(peerId)) {
        attachAnalyser(peerId, stream);
      }
    }

    const interval = setInterval(() => {
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      const nextSpeaking = new Set<string>();
      for (const [id, item] of analysers.entries()) {
        item.analyser.getByteFrequencyData(item.data);
        let sum = 0;
        for (let i = 0; i < item.data.length; i++) sum += item.data[i];
        const avg = sum / item.data.length;
        if (avg > 14) {
          nextSpeaking.add(id);
        }
      }
      setSpeakingIds((prev) => {
        if (prev.size === nextSpeaking.size && [...prev].every((x) => nextSpeaking.has(x))) {
          return prev;
        }
        return nextSpeaking;
      });
    }, 160);

    return () => {
      clearInterval(interval);
      for (const item of analysers.values()) {
        item.source.disconnect();
      }
      void ctx.close().catch(() => {});
    };
  }, [hasRoom, myPlayerId, micOn, mutedPeerIds, streamEpoch]);

  useEffect(() => {
    return () => {
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      cleanupAllPeers();
    };
  }, [cleanupAllPeers]);

  const toggleMic = useCallback(async () => {
    if (micOn) {
      stopLocalMic();
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      onToast('Voice chat requires HTTPS or localhost with microphone support.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      localStreamRef.current = stream;
      const track = stream.getAudioTracks()[0];

      // Update existing peers to send audio
      for (const [peerId, entry] of peersRef.current.entries()) {
        const transceivers = entry.pc.getTransceivers();
        const audioTx = transceivers.find((t) => t.sender === entry.sender) ?? transceivers[0];
        if (audioTx) {
          audioTx.direction = 'sendrecv';
          await audioTx.sender.replaceTrack(track).catch(() => {});
          entry.sender = audioTx.sender;
        } else {
          entry.sender = entry.pc.addTrack(track, stream);
        }

        // Trigger renegotiation so remote receives our track
        try {
          entry.makingOffer = true;
          await entry.pc.setLocalDescription();
          if (entry.pc.localDescription && socketRef.current) {
            socketRef.current.emit('voice:signal', {
              targetPlayerId: peerId,
              signal: {
                type: 'offer',
                sdp: {
                  type: entry.pc.localDescription.type,
                  sdp: entry.pc.localDescription.sdp,
                },
              },
            });
          }
        } catch {
          // Ignore transient negotiation error
        } finally {
          entry.makingOffer = false;
        }
      }

      setMicOn(true);
      socketRef.current?.emit('voice:set_state', { enabled: true });
    } catch {
      onToast('Microphone permission denied or no mic found.');
      setMicOn(false);
    }
  }, [micOn, stopLocalMic, onToast]);

  const toggleMutePeer = useCallback((peerId: string) => {
    setMutedPeerIds((prev) => {
      const next = new Set(prev);
      const shouldMute = !next.has(peerId);
      if (shouldMute) {
        next.add(peerId);
      } else {
        next.delete(peerId);
      }
      const audio = audioElsRef.current.get(peerId);
      if (audio) {
        audio.muted = shouldMute;
      }
      return next;
    });
  }, []);

  return {
    micOn,
    mutedPeerIds,
    speakingIds,
    toggleMic,
    toggleMutePeer,
  };
}
