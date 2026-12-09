import React, { useEffect, useMemo, useState } from 'react';
import {
  COLOR_META,
  GiftStickerEvent,
  MoveOption,
  PLAYER_COLORS,
  Player,
  PlayerColor,
  Point2D,
  RoomState,
  STICKER_CATALOG,
  StickerId,
  getBoardSpec,
  getTokenCoordinates,
} from '@ludo/shared';
import { DiceRollVisual } from '../hooks/useLudoSocket';
import { soundEngine } from '../utils/sound';

interface HexagramBoardProps {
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
}

interface PositionedToken {
  key: string;
  playerId: string;
  color: PlayerColor;
  tokenIndex: number;
  step: number;
  x: number;
  y: number;
  scale: number;
  isMovable: boolean;
  moveOption?: MoveOption;
}

const CENTER_DICE_PIPS: Record<number, Array<[number, number]>> = {
  1: [[0, 0]],
  2: [
    [-9.5, -9.5],
    [9.5, 9.5],
  ],
  3: [
    [-9.5, -9.5],
    [0, 0],
    [9.5, 9.5],
  ],
  4: [
    [-9.5, -9.5],
    [9.5, -9.5],
    [-9.5, 9.5],
    [9.5, 9.5],
  ],
  5: [
    [-9.5, -9.5],
    [9.5, -9.5],
    [0, 0],
    [-9.5, 9.5],
    [9.5, 9.5],
  ],
  6: [
    [-9.5, -10.5],
    [9.5, -10.5],
    [-9.5, 0],
    [9.5, 0],
    [-9.5, 10.5],
    [9.5, 10.5],
  ],
};

function pointsToSvgString(pts: Point2D[]): string {
  return pts.map((p) => `${p.x},${p.y}`).join(' ');
}

interface CenterTimerRingProps {
  turnExpiresAt: number | null;
  totalSeconds: number;
  activeHex: string;
}

const CenterTimerRing: React.FC<CenterTimerRingProps> = React.memo(
  ({ turnExpiresAt, totalSeconds, activeHex }) => {
    const [secondsLeft, setSecondsLeft] = useState<number>(totalSeconds);

    useEffect(() => {
      const update = () => {
        if (!turnExpiresAt) {
          setSecondsLeft(0);
          return;
        }
        setSecondsLeft(Math.max(0, Math.ceil((turnExpiresAt - Date.now()) / 1000)));
      };
      update();
      const id = setInterval(update, 500);
      return () => clearInterval(id);
    }, [turnExpiresAt]);

    const timerRadius = 35;
    const timerCirc = 2 * Math.PI * timerRadius;
    const total = totalSeconds || 30;
    const progress = Math.max(0, Math.min(1, secondsLeft / total));
    const dashOffset = timerCirc * (1 - progress);

    return (
      <g transform="rotate(-90)">
        <circle
          cx="0"
          cy="0"
          r={timerRadius}
          fill="none"
          stroke="#ffffff"
          strokeOpacity="0.22"
          strokeWidth="3.8"
        />
        <circle
          cx="0"
          cy="0"
          r={timerRadius}
          fill="none"
          stroke={secondsLeft <= 6 ? '#ef4444' : activeHex}
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray={timerCirc}
          strokeDashoffset={dashOffset}
          style={{ transition: 'stroke-dashoffset 500ms linear' }}
        />
      </g>
    );
  }
);

export const HexagramBoard: React.FC<HexagramBoardProps> = ({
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
}) => {
  const [animatedStepMap, setAnimatedStepMap] = useState<Record<string, number>>({});
  const [hoveredMove, setHoveredMove] = useState<MoveOption | null>(null);
  const [giftTarget, setGiftTarget] = useState<Player | null>(null);

  const spec = useMemo(() => getBoardSpec(room.boardFormat), [room.boardFormat]);
  const lastMoveId = room.lastMove?.id ?? null;

  useEffect(() => {
    const ev = room.lastMove;
    if (!ev) return;

    const tokenKey = `${ev.playerId}:${ev.tokenIndex}`;
    const steps: number[] = [];
    if (ev.fromStep < 0) {
      steps.push(0);
    } else {
      for (let s = ev.fromStep + 1; s <= ev.toStep; s++) {
        steps.push(s);
      }
    }

    if (steps.length <= 1) {
      if (steps.length === 1) {
        soundEngine.playStep(0);
      }
      setAnimatedStepMap((prev) => {
        if (!(tokenKey in prev)) return prev;
        const copy = { ...prev };
        delete copy[tokenKey];
        return copy;
      });
      return;
    }

    let idx = 0;
    setAnimatedStepMap((prev) => ({ ...prev, [tokenKey]: steps[0] }));
    soundEngine.playStep(0);

    const interval = setInterval(() => {
      idx++;
      if (idx >= steps.length) {
        clearInterval(interval);
        setAnimatedStepMap((prev) => {
          const copy = { ...prev };
          delete copy[tokenKey];
          return copy;
        });
        return;
      }
      soundEngine.playStep(idx);
      setAnimatedStepMap((prev) => ({ ...prev, [tokenKey]: steps[idx] }));
    }, 95);

    return () => clearInterval(interval);
  }, [lastMoveId]);

  useEffect(() => {
    setHoveredMove(null);
  }, [room.validMoves, room.turnPhase]);

  const playerByArm = useMemo(() => {
    const map = new Map<number, Player>();
    for (const p of room.players) {
      map.set(p.armIndex, p);
    }
    return map;
  }, [room.players]);

  const armColorMap = useMemo(() => {
    const used = new Set(room.players.map((p) => p.color));
    const unused = PLAYER_COLORS.filter((c) => !used.has(c));
    let unusedPtr = 0;

    const map = new Map<number, PlayerColor>();
    for (let arm = 0; arm < spec.armCount; arm++) {
      const p = playerByArm.get(arm);
      if (p) {
        map.set(arm, p.color);
      } else {
        map.set(arm, unused[unusedPtr++] ?? PLAYER_COLORS[arm % PLAYER_COLORS.length]);
      }
    }
    return map;
  }, [spec.armCount, playerByArm, room.players]);

  const activeArmSet = useMemo(
    () => new Set(spec.activeArmIndices),
    [spec.activeArmIndices]
  );

  const isMyMoveTurn =
    room.phase === 'playing' &&
    room.currentTurnPlayerId === myPlayerId &&
    room.turnPhase === 'awaiting_move';

  const canRollNow =
    room.phase === 'playing' &&
    room.currentTurnPlayerId === myPlayerId &&
    room.turnPhase === 'awaiting_roll';

  const validMoveByToken = useMemo(() => {
    const map = new Map<number, MoveOption>();
    if (isMyMoveTurn) {
      for (const m of room.validMoves) {
        map.set(m.tokenIndex, m);
      }
    }
    return map;
  }, [isMyMoveTurn, room.validMoves]);

  const positionedTokens = useMemo(() => {
    const raw: Array<{
      key: string;
      player: Player;
      tokenIndex: number;
      step: number;
      basePos: Point2D;
    }> = [];

    for (const player of room.players) {
      for (const token of player.tokens) {
        const key = `${player.id}:${token.index}`;
        const displayStep =
          key in animatedStepMap ? animatedStepMap[key] : token.step;
        const basePos = getTokenCoordinates(
          room.boardFormat,
          player.armIndex,
          token.index,
          displayStep
        );
        raw.push({
          key,
          player,
          tokenIndex: token.index,
          step: displayStep,
          basePos,
        });
      }
    }

    const groups = new Map<string, typeof raw>();
    for (const item of raw) {
      const groupKey =
        item.step < 0
          ? `yard-${item.key}`
          : `${Math.round(item.basePos.x)},${Math.round(item.basePos.y)}`;
      const arr = groups.get(groupKey) ?? [];
      arr.push(item);
      groups.set(groupKey, arr);
    }

    const result: PositionedToken[] = [];
    for (const group of groups.values()) {
      const count = group.length;
      group.forEach((item, idx) => {
        let dx = 0;
        let dy = 0;
        let scale = 1;

        if (count > 1) {
          scale = count <= 2 ? 0.84 : 0.72;
          const radius = item.step === spec.finishStep ? 9.5 : count === 2 ? 6.5 : 8.5;
          const angle = (idx * 2 * Math.PI) / count - Math.PI / 2;
          dx = Math.cos(angle) * radius;
          dy = Math.sin(angle) * radius;
        }

        const moveOption =
          item.player.id === myPlayerId
            ? validMoveByToken.get(item.tokenIndex)
            : undefined;

        result.push({
          key: item.key,
          playerId: item.player.id,
          color: item.player.color,
          tokenIndex: item.tokenIndex,
          step: item.step,
          x: item.basePos.x + dx,
          y: item.basePos.y + dy,
          scale,
          isMovable: Boolean(moveOption),
          moveOption,
        });
      });
    }

    result.sort((a, b) => Number(a.isMovable) - Number(b.isMovable));
    return result;
  }, [
    room.players,
    room.boardFormat,
    spec.finishStep,
    myPlayerId,
    animatedStepMap,
    validMoveByToken,
  ]);

  const hoverTargetCoord = useMemo(() => {
    if (!hoveredMove || !myPlayerId) return null;
    const me = room.players.find((p) => p.id === myPlayerId);
    if (!me) return null;
    return getTokenCoordinates(
      room.boardFormat,
      me.armIndex,
      hoveredMove.tokenIndex,
      hoveredMove.toStep
    );
  }, [hoveredMove, myPlayerId, room.players, room.boardFormat]);

  const currentPlayer = room.players.find((p) => p.id === room.currentTurnPlayerId);
  const currentMeta = currentPlayer ? COLOR_META[currentPlayer.color] : null;
  const diceVal = diceVisual?.value ?? room.diceValue ?? 6;
  const diceRolling = Boolean(diceVisual?.rolling);
  const pips = CENTER_DICE_PIPS[diceVal] ?? CENTER_DICE_PIPS[6];

  const cellW = spec.cellSize;
  const isRadial = room.boardFormat === '5p' || room.boardFormat === '6p';
  const viewBoxStr = isRadial ? '-326 -326 652 652' : '-290 -324 580 648';

  const tabW = isRadial ? 190 : 220;
  const tabH = 36;
  const micX = isRadial ? -76 : -90;
  const nameX = isRadial ? -58 : -72;
  const livesX = (isSelf: boolean) =>
    isRadial ? (isSelf ? 70 : 38) : isSelf ? 84 : 52;
  const giftX = isRadial ? 75 : 90;

  return (
    <div className="relative w-full h-full flex items-center justify-center select-none">
      <svg
        viewBox={viewBoxStr}
        className="w-full h-full max-w-[min(100vw,920px)] max-h-[min(92dvh,920px)]"
        role="img"
        aria-label={`${room.boardFormat} Ludo board`}
      >
        {/* Crisp outer tray frame for 2p/4p square board */}
        {!isRadial && (
          <rect
            x="-288"
            y="-288"
            width="576"
            height="576"
            rx="16"
            className="fill-slate-200 dark:fill-slate-800 stroke-slate-400 dark:stroke-slate-700"
            strokeWidth="3"
          />
        )}

        {/* Arm Background Plates */}
        {spec.armOutlines.map((poly, armIdx) => (
          <polygon
            key={`arm-plate-${armIdx}`}
            points={pointsToSvgString(poly)}
            className="fill-white dark:fill-slate-900 stroke-slate-500 dark:stroke-slate-700"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
        ))}

        {/* Trapezoid Home Connectors (5p / 6p) */}
        {isRadial &&
          spec.trapezoids.map((poly, armIdx) => {
            const color = armColorMap.get(armIdx) ?? 'red';
            const meta = COLOR_META[color];
            return (
              <polygon
                key={`trap-${armIdx}`}
                points={pointsToSvgString(poly)}
                fill={meta.hex}
                className="stroke-slate-700 dark:stroke-slate-900"
                strokeWidth="1.6"
                strokeLinejoin="round"
              />
            );
          })}

        {/* Square Center Finish Triangles (2p / 4p) */}
        {!isRadial && (
          <g>
            {Array.from({ length: 4 }).map((_, armIdx) => {
              const vLeft = spec.centerPolygon[(armIdx + 3) % 4];
              const vRight = spec.centerPolygon[armIdx];
              const isArmActive = activeArmSet.has(armIdx);
              const color = armColorMap.get(armIdx) ?? 'red';
              const meta = COLOR_META[color];
              return (
                <polygon
                  key={`sq-tri-${armIdx}`}
                  points={`0,0 ${vLeft.x},${vLeft.y} ${vRight.x},${vRight.y}`}
                  fill={isArmActive ? meta.hex : '#334155'}
                  fillOpacity={isArmActive ? 0.94 : 0.35}
                  className="stroke-slate-700 dark:stroke-slate-900"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                />
              );
            })}
          </g>
        )}

        {/* Home Base Wedges / Corners + Crisp Inner Yard + Large Nameplate */}
        {spec.bases.map((base) => {
          const armIdx = base.armIndex;
          const isArmActive = activeArmSet.has(armIdx);
          const player = playerByArm.get(armIdx);
          const color = armColorMap.get(armIdx) ?? 'red';
          const meta = COLOR_META[color];
          const isCurrentTurn = Boolean(player && player.id === room.currentTurnPlayerId);

          if (!isArmActive) {
            return (
              <polygon
                key={`inactive-base-${armIdx}`}
                points={pointsToSvgString(base.wedgePolygon)}
                className="fill-slate-100 dark:fill-slate-800/80 stroke-slate-300 dark:stroke-slate-700"
                strokeWidth="1.6"
                strokeLinejoin="round"
              />
            );
          }

          const maxChars = isRadial ? 9 : 11;
          const shortName = player
            ? player.name.length > maxChars
              ? `${player.name.slice(0, maxChars - 1)}…`
              : player.name
            : '';
          const isSelf = player?.id === myPlayerId;
          const isLocallyMuted = player ? mutedPeerIds.has(player.id) : false;
          const isMicLive = player ? (isSelf ? micOn : player.micOn && !isLocallyMuted) : false;
          const isSpeaking = player ? speakingIds.has(player.id) && isMicLive : false;

          return (
            <g key={`base-${armIdx}`}>
              {/* Outer Nameplate Bar (Large Name + Mic + Lives + Gift Box) */}
              {player && (
                <g
                  transform={`translate(${base.tabCenter.x}, ${base.tabCenter.y}) rotate(${base.tabAngleDeg})`}
                >
                  <rect
                    x={-tabW / 2}
                    y={-tabH / 2}
                    width={tabW}
                    height={tabH}
                    rx="10"
                    fill={meta.hex}
                    stroke={isCurrentTurn ? '#ffffff' : '#1e293b'}
                    strokeWidth={isCurrentTurn ? '3' : '1.6'}
                  />
                  <g transform={base.tabFlipText ? 'rotate(180)' : undefined}>
                    {/* Mic Toggle / Mute Icon */}
                    <g
                      transform={`translate(${micX}, 0)`}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (isSelf) {
                          onToggleMic();
                        } else {
                          onToggleMutePeer(player.id);
                        }
                      }}
                      className="cursor-pointer"
                      role="button"
                      aria-label={
                        isSelf
                          ? micOn
                            ? 'Turn microphone off'
                            : 'Turn microphone on'
                          : isLocallyMuted
                          ? `Unmute ${player.name}`
                          : `Mute ${player.name}`
                      }
                    >
                      {isSpeaking && (
                        <circle
                          cx="0"
                          cy="0"
                          r="14.5"
                          fill="#10b981"
                          fillOpacity="0.45"
                          className="animate-token-pulse"
                        />
                      )}
                      <circle
                        cx="0"
                        cy="0"
                        r="11.5"
                        fill={
                          isLocallyMuted
                            ? '#e11d48'
                            : isMicLive
                            ? '#10b981'
                            : '#0f172a'
                        }
                        fillOpacity={isLocallyMuted || isMicLive ? 0.96 : 0.36}
                      />
                      <g transform="scale(0.82)">
                        <rect
                          x="-2.6"
                          y="-6.5"
                          width="5.2"
                          height="8.5"
                          rx="2.6"
                          fill="#ffffff"
                        />
                        <path
                          d="M -5.5 -2 A 5.5 5.5 0 0 0 5.5 -2 M 0 3.5 V 6.8 M -3 6.8 H 3"
                          fill="none"
                          stroke="#ffffff"
                          strokeWidth="1.6"
                          strokeLinecap="round"
                        />
                        {(!isMicLive || isLocallyMuted) && (
                          <line
                            x1="-6.5"
                            y1="-6.5"
                            x2="6.5"
                            y2="6.5"
                            stroke="#ffffff"
                            strokeWidth="2"
                            strokeLinecap="round"
                          />
                        )}
                      </g>
                    </g>

                    {/* Bold Player Name */}
                    <text
                      x={nameX}
                      y="5"
                      textAnchor="start"
                      fontSize="14.5"
                      fontWeight="800"
                      fill={meta.contrastText}
                    >
                      {shortName}
                      {isSelf ? ' •' : ''}
                      {!player.connected ? ' ⏸' : ''}
                    </text>

                    {/* Lives Pill or Rank */}
                    {player.rank !== null ? (
                      <text
                        x={isSelf ? (isRadial ? 80 : 94) : (isRadial ? 52 : 66)}
                        y="5"
                        textAnchor="end"
                        fontSize="14"
                        fontWeight="900"
                        fill={meta.contrastText}
                      >
                        #{player.rank}
                      </text>
                    ) : (
                      <g transform={`translate(${livesX(isSelf)}, 0)`}>
                        <rect
                          x="-18"
                          y="-11"
                          width="36"
                          height="22"
                          rx="11"
                          fill="#0f172a"
                          fillOpacity="0.32"
                        />
                        <text
                          x="0"
                          y="4.5"
                          textAnchor="middle"
                          fontSize="12"
                          fontWeight="800"
                          fill={player.lives <= 2 ? '#fecdd3' : '#ffffff'}
                        >
                          ♥{player.lives}
                        </text>
                      </g>
                    )}

                    {/* Gift Box Button beside other players' names */}
                    {!isSelf && (
                      <g
                        transform={`translate(${giftX}, 0)`}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (player.connected) {
                            setGiftTarget(player);
                          }
                        }}
                        className={player.connected ? 'cursor-pointer' : 'opacity-45'}
                        role="button"
                        aria-label={`Send gift sticker to ${player.name}`}
                      >
                        <circle
                          cx="0"
                          cy="0"
                          r="12"
                          fill="#ffffff"
                          fillOpacity="0.95"
                        />
                        <g transform="scale(0.95)">
                          <rect
                            x="-5.5"
                            y="-2"
                            width="11"
                            height="7.5"
                            rx="1.2"
                            fill="#ec4899"
                          />
                          <rect
                            x="-6.5"
                            y="-4.5"
                            width="13"
                            height="3"
                            rx="1"
                            fill="#db2777"
                          />
                          <rect x="-1" y="-4.5" width="2" height="10" fill="#fde047" />
                          <path
                            d="M 0 -4.5 C -2.5 -7.5, -5 -6, -1 -4.5 Z M 0 -4.5 C 2.5 -7.5, 5 -6, 1 -4.5 Z"
                            fill="#fde047"
                          />
                        </g>
                      </g>
                    )}
                  </g>
                </g>
              )}

              {/* Solid Colored Base Polygon */}
              <polygon
                points={pointsToSvgString(base.wedgePolygon)}
                fill={meta.hex}
                className="stroke-slate-700 dark:stroke-slate-900"
                strokeWidth="1.8"
                strokeLinejoin="round"
              />

              {/* Active turn glow frame inside base */}
              {isCurrentTurn && (
                <polygon
                  points={pointsToSvgString(base.wedgePolygon)}
                  fill="none"
                  stroke="#ffffff"
                  strokeWidth="4.5"
                  strokeLinejoin="round"
                  opacity="0.75"
                />
              )}

              {/* Pro White Circular Yard Pad */}
              <circle
                cx={base.center.x}
                cy={base.center.y}
                r={base.circleRadius * 0.92}
                fill="#ffffff"
                fillOpacity="0.96"
                stroke={meta.darkHex}
                strokeOpacity="0.35"
                strokeWidth="2.5"
              />

              {/* 4 Colored Recessed Token Sockets */}
              {base.slots.map((slot, sIdx) => (
                <circle
                  key={`slot-${armIdx}-${sIdx}`}
                  cx={slot.x}
                  cy={slot.y}
                  r={isRadial ? 14 : 18}
                  fill={meta.lightHex}
                  stroke={meta.hex}
                  strokeWidth="2"
                />
              ))}
            </g>
          );
        })}

        {/* Main Track Cells */}
        {spec.mainTrackCells.map((cell) => {
          const isOwnerActive =
            cell.ownerArmIndex !== undefined && activeArmSet.has(cell.ownerArmIndex);
          const ownerColor =
            cell.ownerArmIndex !== undefined
              ? armColorMap.get(cell.ownerArmIndex) ?? 'red'
              : null;
          const meta = ownerColor ? COLOR_META[ownerColor] : null;
          const isTipArrow = cell.u === 0 && cell.v === spec.armRows - 1;
          const armOwnerColor = armColorMap.get(cell.armIndex) ?? 'red';
          const armMeta = COLOR_META[armOwnerColor];
          const armHasPlayer = activeArmSet.has(cell.armIndex);

          return (
            <g
              key={cell.id}
              transform={`translate(${cell.x}, ${cell.y}) rotate(${cell.angleDeg})`}
            >
              <rect
                x={-cellW / 2}
                y={-cellW / 2}
                width={cellW}
                height={cellW}
                fill={
                  cell.kind === 'start' && isOwnerActive && meta
                    ? meta.hex
                    : undefined
                }
                className={
                  cell.kind === 'start' && isOwnerActive
                    ? 'stroke-slate-700/80 dark:stroke-slate-900'
                    : cell.kind === 'safe'
                    ? 'fill-amber-50 dark:fill-amber-950/50 stroke-slate-400 dark:stroke-slate-700'
                    : 'fill-white dark:fill-slate-900 stroke-slate-400 dark:stroke-slate-700'
                }
                strokeWidth="1.2"
              />

              {cell.kind === 'start' && isOwnerActive && (
                <path
                  d="M 0 8 L -6.5 -2 L -2.4 -2 L -2.4 -9 L 2.4 -9 L 2.4 -2 L 6.5 -2 Z"
                  fill={meta?.contrastText ?? '#ffffff'}
                  opacity="0.9"
                />
              )}

              {isTipArrow && armHasPlayer && (
                <path
                  d="M 0 9 L -7 1 L -2.6 1 L -2.6 -9 L 2.6 -9 L 2.6 1 L 7 1 Z"
                  fill={armMeta.hex}
                />
              )}

              {cell.kind === 'safe' && (
                <path
                  d="M0,-10.5 L3,-3.8 L10.2,-3.2 L4.6,1.6 L6.3,8.8 L0,5 L-6.3,8.8 L-4.6,1.6 L-10.2,-3.2 L-3,-3.8 Z"
                  fill="#f59e0b"
                  fillOpacity="0.24"
                  stroke="#d97706"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                />
              )}
            </g>
          );
        })}

        {/* Home Column Rectangular Squares */}
        {spec.homeColumnCells.map((col, armIdx) => {
          const isArmActive = activeArmSet.has(armIdx);
          const color = armColorMap.get(armIdx) ?? 'red';
          const meta = COLOR_META[color];

          return col
            .filter((cell) => cell.kind === 'home_col')
            .map((cell) => (
              <g
                key={cell.id}
                transform={`translate(${cell.x}, ${cell.y}) rotate(${cell.angleDeg})`}
              >
                <rect
                  x={-cellW / 2}
                  y={-cellW / 2}
                  width={cellW}
                  height={cellW}
                  fill={isArmActive ? meta.hex : undefined}
                  className={
                    isArmActive
                      ? 'stroke-white/70 dark:stroke-slate-900/80'
                      : 'fill-slate-100 dark:fill-slate-800 stroke-slate-300 dark:stroke-slate-700'
                  }
                  strokeWidth="1.2"
                />
                {isArmActive && (
                  <circle cx="0" cy="0" r="4" fill="#ffffff" fillOpacity="0.35" />
                )}
              </g>
            ));
        })}

        {/* Central Dark Polygon + Interactive Middle Dice + Turn Timer Ring */}
        <g
          onClick={canRollNow ? onRollDice : undefined}
          className={canRollNow ? 'cursor-pointer' : undefined}
          role={canRollNow ? 'button' : undefined}
          aria-label={canRollNow ? 'Roll dice' : undefined}
        >
          {isRadial ? (
            <polygon
              points={pointsToSvgString(spec.centerPolygon)}
              fill="#1e1b4b"
              stroke="#0f172a"
              strokeWidth="2.4"
              strokeLinejoin="round"
            />
          ) : (
            <circle
              cx="0"
              cy="0"
              r="41"
              fill="#1e1b4b"
              stroke="#ffffff"
              strokeWidth="2.5"
            />
          )}

          {/* Turn timer circular progress ring around center dice */}
          {room.phase === 'playing' && (
            <CenterTimerRing
              turnExpiresAt={room.turnExpiresAt}
              totalSeconds={room.settings.turnTimerSeconds}
              activeHex={currentMeta?.hex ?? '#ffffff'}
            />
          )}

          {/* Pulse ring when waiting for your roll */}
          {canRollNow && (
            <circle
              cx="0"
              cy="0"
              r="39"
              fill="none"
              stroke={currentMeta?.hex ?? '#ffffff'}
              strokeWidth="3"
              className="animate-token-pulse"
            />
          )}

          {/* Center Dice */}
          <g className={diceRolling ? 'animate-dice-tumble' : undefined}>
            <rect
              x="-24"
              y="-24"
              width="48"
              height="48"
              rx="11"
              fill="#ffffff"
              stroke={
                canRollNow && currentMeta
                  ? currentMeta.hex
                  : '#cbd5e1'
              }
              strokeWidth={canRollNow ? '3.4' : '1.8'}
            />
            <rect
              x="-20"
              y="-20"
              width="40"
              height="40"
              rx="8"
              fill="none"
              stroke="#e2e8f0"
              strokeWidth="1"
            />
            {pips.map(([px, py], i) => (
              <circle
                key={`cpip-${i}`}
                cx={px}
                cy={py}
                r="4"
                fill={
                  diceVal === 6 && currentMeta
                    ? currentMeta.hex
                    : '#0f172a'
                }
              />
            ))}
          </g>
        </g>

        {/* Hover Target Ring */}
        {hoverTargetCoord && (
          <g transform={`translate(${hoverTargetCoord.x}, ${hoverTargetCoord.y})`}>
            <circle
              r="17"
              fill="none"
              stroke="#10b981"
              strokeWidth="3"
              strokeDasharray="4 3"
            />
          </g>
        )}

        {/* Tokens Layer */}
        {positionedTokens.map((t) => {
          const meta = COLOR_META[t.color];
          const finished = t.step === spec.finishStep;

          return (
            <g
              key={t.key}
              style={{
                transform: `translate(${t.x}px, ${t.y}px) scale(${t.scale})`,
                transition: 'transform 90ms ease-out',
              }}
              onClick={
                t.isMovable ? () => onMoveToken(t.tokenIndex) : undefined
              }
              onMouseEnter={
                t.moveOption ? () => setHoveredMove(t.moveOption!) : undefined
              }
              onMouseLeave={
                t.moveOption ? () => setHoveredMove(null) : undefined
              }
              className={t.isMovable ? 'cursor-pointer' : 'pointer-events-none'}
              role={t.isMovable ? 'button' : undefined}
              aria-label={
                t.isMovable
                  ? `Move ${meta.label} token ${t.tokenIndex + 1}`
                  : undefined
              }
            >
              {t.isMovable && (
                <circle
                  cx="0"
                  cy="0"
                  r="21"
                  fill={meta.hex}
                  fillOpacity="0.34"
                  stroke="#ffffff"
                  strokeWidth="2.8"
                  className="animate-token-pulse"
                />
              )}

              {t.isMovable && <circle cx="0" cy="0" r="24" fill="transparent" />}

              <g>
                <circle
                  cx="0"
                  cy="2.4"
                  r={finished ? 11.5 : 14.5}
                  fill="#0f172a"
                  fillOpacity="0.3"
                />
                <circle
                  cx="0"
                  cy="0"
                  r={finished ? 11.5 : 14.5}
                  fill={meta.hex}
                  stroke="#ffffff"
                  strokeWidth={t.isMovable ? 3.2 : 2.5}
                />
                <circle
                  cx="0"
                  cy="0"
                  r={finished ? 5.8 : 7.5}
                  fill={meta.darkHex}
                  fillOpacity="0.52"
                  stroke="#ffffff"
                  strokeOpacity="0.65"
                  strokeWidth="1.2"
                />
                <circle cx="-3.8" cy="-3.8" r="2.8" fill="#ffffff" fillOpacity="0.72" />
              </g>
            </g>
          );
        })}

        {/* Full-Base Gift Overlay (shows sticker big across the target player's ENTIRE color box!) */}
        {spec.bases.map((base) => {
          const player = playerByArm.get(base.armIndex);
          if (!player) return null;
          const activeGift = activeGiftsByPlayer[player.id];
          if (!activeGift) return null;
          const sticker = STICKER_CATALOG.find((s) => s.id === activeGift.stickerId);
          if (!sticker) return null;
          const meta = COLOR_META[player.color];

          return (
            <g
              key={`gift-full-${player.id}-${activeGift.id}`}
              className="pointer-events-none"
            >
              {/* Full colored box celebration glow */}
              <polygon
                points={pointsToSvgString(base.wedgePolygon)}
                fill={meta.hex}
                fillOpacity="0.88"
                stroke="#fde047"
                strokeWidth="4.5"
                strokeLinejoin="round"
                className="animate-gift-pop"
              />
              <g transform={`translate(${base.center.x}, ${base.center.y})`}>
                <g className="animate-gift-pop">
                  <circle
                    cx="0"
                    cy="0"
                    r={isRadial ? 48 : 66}
                    fill="#ffffff"
                    fillOpacity="0.96"
                    stroke={meta.hex}
                    strokeWidth="3.5"
                  />
                  <text
                    x="0"
                    y={isRadial ? 16 : 22}
                    textAnchor="middle"
                    fontSize={isRadial ? 54 : 74}
                  >
                    {sticker.emoji}
                  </text>
                  <rect
                    x={isRadial ? -44 : -56}
                    y={isRadial ? 26 : 38}
                    width={isRadial ? 88 : 112}
                    height="22"
                    rx="11"
                    fill="#0f172a"
                    fillOpacity="0.88"
                  />
                  <text
                    x="0"
                    y={isRadial ? 40 : 52}
                    textAnchor="middle"
                    fontSize={isRadial ? 10.5 : 12}
                    fontWeight="800"
                    fill="#ffffff"
                  >
                    from {activeGift.fromName.slice(0, 12)}
                  </text>
                </g>
              </g>
            </g>
          );
        })}
      </svg>

      {/* Sticker Picker Modal when a player's Gift Box is tapped */}
      {giftTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/45 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setGiftTarget(null)}
        >
          <div
            className="w-full max-w-xs rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-2xl space-y-3 animate-float-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-3 h-3 rounded-full shrink-0"
                  style={{ backgroundColor: COLOR_META[giftTarget.color].hex }}
                />
                <p className="font-bold text-sm truncate">
                  Gift to {giftTarget.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setGiftTarget(null)}
                className="text-xs font-semibold px-2 py-1 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="grid grid-cols-4 gap-2">
              {STICKER_CATALOG.map((sticker) => (
                <button
                  key={sticker.id}
                  type="button"
                  onClick={() => {
                    onSendGift(giftTarget.id, sticker.id);
                    setGiftTarget(null);
                  }}
                  className="flex flex-col items-center justify-center gap-0.5 py-2 px-1 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-pink-50 dark:hover:bg-pink-500/15 hover:border-pink-300 dark:hover:border-pink-500/40 active:scale-95 transition cursor-pointer"
                >
                  <span className="text-2xl leading-none">{sticker.emoji}</span>
                  <span className="text-[10px] font-medium text-slate-600 dark:text-slate-300">
                    {sticker.label}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
