# Gossip Central — Real-Time Multiplayer Ludo

An ad-free, tracker-free, installable PWA multiplayer Ludo web game for 2 to 6 friends with built-in real-time voice chat. No login or signup required — enter a display name (or click an invite link directly), pick a color, and play.

## Features

- **Adaptive Board Formats**: Dedicated **2P** (2-corner square), **4P** (4-corner square), **5P** (5-arm pentagon), and **6P** (6-arm hexagon) layouts with an interactive center dice.
- **Rooms & 1-Click Invite Links**: 5-character room codes, `/?room=CODE` and `/room/CODE` direct join links, color selection, host kick, and configurable rules (turn timer, bonus turn on capture/home).
- **Real-Time Voice Chat**: Peer-to-peer WebRTC voice chat with per-player name-side mic/mute toggles and speaking indicators (requires `localhost` or `HTTPS`).
- **6-Lives Auto-Exit & 60s Reconnect**: Players start with 6 lives (`♥6`); missing 6 turns auto-exits the player cleanly. Disconnected players have 60 seconds to rejoin and keep their seat.
- **PWA & Themes**: Offline asset caching via `vite-plugin-pwa`, Web Audio API sound effects with mute toggle, and dark/light themes.

## Architecture

- **`shared/` (`@ludo/shared`)**: TypeScript types, multi-format board geometry (`BOARD_SPECS` for `2p`, `4p`, `5p`, `6p`), and deterministic rule helpers.
- **`server/` (`@ludo/server`)**: Authoritative Node.js + Express + Socket.IO server (`crypto.randomInt` dice, turn timers, WebRTC signaling relay, Vitest suite).
- **`client/` (`@ludo/client`)**: React 19 + Vite + TypeScript + Tailwind CSS v4 frontend.

## Local Development

```bash
npm install
npm run dev
```

- Frontend: `http://localhost:5173` (proxies `/socket.io` and `/health` to `:3001`)
- Backend: `http://localhost:3001`

## Production Build & Tests

```bash
npm run build
npm test
```

## Free-Tier Deployment

1. **Backend (Render / Railway)**:
   - Deploy from the repo root using [`render.yaml`](render.yaml):
     - **Build command**: `npm install --include=dev && npm --workspace=shared run build && npm --workspace=server run build`
     - **Start command**: `npm --workspace=server run start`
     - **Health check**: `/health`
   - Set `CLIENT_ORIGIN` to your deployed frontend URL (e.g. `https://gossip-central.vercel.app`).
2. **Frontend (Vercel / Netlify)**:
   - Deploy from the repo root using [`vercel.json`](vercel.json) or [`netlify.toml`](netlify.toml):
     - **Build command**: `npm install --include=dev && npm --workspace=shared run build && npm --workspace=client run build`
     - **Output directory**: `client/dist`
   - Set `VITE_SERVER_URL` to your deployed backend URL.
