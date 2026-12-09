import http from 'node:http';
import express from 'express';
import cors from 'cors';
import { Server } from 'socket.io';
import {
  ClientToServerEvents,
  PLAYER_COLORS,
  PlayerColor,
  ServerToClientEvents,
  StickerId,
  VoiceSignalData,
} from '@ludo/shared';
import { RoomManager } from './roomManager.js';
import { toPublicRoomState } from './gameEngine.js';

const PORT = Number(process.env.PORT || 3001);
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN;

const corsOrigin = CLIENT_ORIGIN
  ? CLIENT_ORIGIN.split(',')
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter(Boolean)
  : true;

const app = express();
app.disable('x-powered-by');
app.use(cors({ origin: corsOrigin }));
app.use(express.json({ limit: '16kb' }));

const httpServer = http.createServer(app);
httpServer.keepAliveTimeout = 65_000;
httpServer.headersTimeout = 66_000;

const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer, {
  cors: {
    origin: corsOrigin,
    methods: ['GET', 'POST'],
  },
  maxHttpBufferSize: 1e5,
  perMessageDeflate: false,
  pingInterval: 25_000,
  pingTimeout: 20_000,
});

const roomManager = new RoomManager({
  onStateChanged: (room) => {
    io.to(room.code).emit('room:state', toPublicRoomState(room));
  },
  onDiceRolled: (room, payload) => {
    io.to(room.code).emit('game:dice_rolled', payload);
  },
  onTokenMoved: (room, event) => {
    io.to(room.code).emit('game:token_moved', event);
  },
  onPlayerKicked: (socketId, reason) => {
    const sock = io.sockets.sockets.get(socketId);
    if (sock) {
      sock.emit('room:kicked', { reason });
      for (const r of sock.rooms) {
        if (r !== sock.id) sock.leave(r);
      }
    }
  },
  onPlayerAutoExited: (socketId, reason) => {
    const sock = io.sockets.sockets.get(socketId);
    if (sock) {
      sock.emit('room:auto_exited', { reason });
      for (const r of sock.rooms) {
        if (r !== sock.id) sock.leave(r);
      }
    }
  },
  onRoomClosed: (roomCode, reason) => {
    io.to(roomCode).emit('room:closed', { reason });
    io.in(roomCode).socketsLeave(roomCode);
  },
});

app.get('/', (_req, res) => {
  res.json({ ok: true, service: 'gossip-central-server' });
});

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    rooms: roomManager.getRoomCount(),
    uptimeSeconds: Math.floor(process.uptime()),
  });
});

function safeAck<T>(ack: unknown, value: T): void {
  if (typeof ack === 'function') {
    (ack as (v: T) => void)(value);
  }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

io.on('connection', (socket) => {
  socket.on('room:create', (payload, ack) => {
    if (!isPlainObject(payload) || typeof payload.playerName !== 'string' || typeof payload.playerToken !== 'string') {
      safeAck(ack, { ok: false, error: 'Invalid request payload.' });
      return;
    }
    const res = roomManager.createRoom(socket.id, payload.playerName, payload.playerToken);
    if (res.ok && res.code) {
      socket.join(res.code);
    }
    safeAck(ack, res);
  });

  socket.on('room:join', (payload, ack) => {
    if (
      !isPlainObject(payload) ||
      typeof payload.code !== 'string' ||
      typeof payload.playerName !== 'string' ||
      typeof payload.playerToken !== 'string'
    ) {
      safeAck(ack, { ok: false, error: 'Invalid request payload.' });
      return;
    }
    const res = roomManager.joinRoom(socket.id, payload.code, payload.playerName, payload.playerToken);
    if (res.ok && res.code) {
      socket.join(res.code);
    }
    safeAck(ack, res);
  });

  socket.on('room:leave', (ack) => {
    const seat = roomManager.getSeat(socket.id);
    if (seat) {
      socket.leave(seat.room.code);
    }
    roomManager.leaveRoom(socket.id);
    if (typeof ack === 'function') ack();
  });

  socket.on('room:select_color', (payload, ack) => {
    if (!isPlainObject(payload) || !PLAYER_COLORS.includes(payload.color as PlayerColor)) {
      safeAck(ack, { ok: false, error: 'Invalid color.' });
      return;
    }
    const res = roomManager.selectColor(socket.id, payload.color as PlayerColor);
    safeAck(ack, res);
  });

  socket.on('room:update_settings', (patch, ack) => {
    if (!isPlainObject(patch)) {
      safeAck(ack, { ok: false, error: 'Invalid settings.' });
      return;
    }
    const res = roomManager.updateSettings(socket.id, patch);
    safeAck(ack, res);
  });

  socket.on('room:kick', (payload, ack) => {
    if (!isPlainObject(payload) || typeof payload.targetPlayerId !== 'string') {
      safeAck(ack, { ok: false, error: 'Invalid player ID.' });
      return;
    }
    const res = roomManager.kickPlayer(socket.id, payload.targetPlayerId);
    safeAck(ack, res);
  });

  socket.on('game:start', (ack) => {
    const res = roomManager.startGame(socket.id);
    safeAck(ack, res);
  });

  socket.on('game:roll_dice', (ack) => {
    const res = roomManager.rollDice(socket.id);
    safeAck(ack, res);
  });

  socket.on('game:move_token', (payload, ack) => {
    if (!isPlainObject(payload) || typeof payload.tokenIndex !== 'number' || !Number.isInteger(payload.tokenIndex)) {
      safeAck(ack, { ok: false, error: 'Invalid token selection.' });
      return;
    }
    const res = roomManager.moveToken(socket.id, payload.tokenIndex);
    safeAck(ack, res);
  });

  socket.on('game:play_again', (ack) => {
    const res = roomManager.playAgain(socket.id);
    safeAck(ack, res);
  });

  socket.on('voice:set_state', (payload) => {
    if (!isPlainObject(payload)) return;
    roomManager.setVoiceState(socket.id, Boolean(payload.enabled));
  });

  socket.on('voice:signal', (payload) => {
    if (
      !isPlainObject(payload) ||
      typeof payload.targetPlayerId !== 'string' ||
      !isPlainObject(payload.signal)
    ) {
      return;
    }
    const sigType = payload.signal.type;
    if (sigType !== 'offer' && sigType !== 'answer' && sigType !== 'ice') {
      return;
    }
    const relay = roomManager.getVoiceRelayTarget(socket.id, payload.targetPlayerId);
    if (!relay) return;
    io.to(relay.targetSocketId).emit('voice:signal', {
      fromPlayerId: relay.fromPlayerId,
      signal: payload.signal as unknown as VoiceSignalData,
    });
  });

  socket.on('gift:send', (payload, ack) => {
    if (
      !isPlainObject(payload) ||
      typeof payload.targetPlayerId !== 'string' ||
      typeof payload.stickerId !== 'string'
    ) {
      safeAck(ack, { ok: false, error: 'Invalid gift payload.' });
      return;
    }
    const res = roomManager.sendGift(
      socket.id,
      payload.targetPlayerId,
      payload.stickerId as StickerId
    );
    if (!res.ok || !res.event || !res.targetSocketId) {
      safeAck(ack, { ok: false, error: res.error || 'Could not send gift.' });
      return;
    }
    io.to(res.targetSocketId).emit('gift:received', res.event);
    if (res.senderSocketId && res.senderSocketId !== res.targetSocketId) {
      io.to(res.senderSocketId).emit('gift:received', res.event);
    }
    safeAck(ack, { ok: true });
  });

  socket.on('disconnect', () => {
    roomManager.handleDisconnect(socket.id);
  });
});

function gracefulShutdown(signal: string) {
  console.log(`Received ${signal}, shutting down gracefully...`);
  roomManager.shutdown();
  io.close(() => {
    httpServer.close(() => {
      process.exit(0);
    });
  });
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`Gossip Central server listening on http://0.0.0.0:${PORT}`);
});
