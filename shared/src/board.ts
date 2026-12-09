import {
  BaseLayout,
  BoardCell,
  BoardFormat,
  BoardSpec,
  ColorMeta,
  PLAYER_COLORS,
  PlayerColor,
  Point2D,
} from './types.js';

/**
 * MULTI-FORMAT LUDO BOARD GEOMETRY (2p, 4p, 5p, 6p)
 * =================================================
 *
 * Supports four dedicated board layouts matching player count:
 * - '2p': Classic 15x15 4-arm square board with 2 opposite active corner bases (arms 0 & 2).
 * - '4p': Classic 15x15 4-arm square board with all 4 corner bases (arms 0..3).
 * - '5p': 5-arm Pentagon radial board (55 main track squares, 5 full triangular wedge bases).
 * - '6p': 6-arm Hexagon radial board (66 main track squares, 6 full triangular wedge bases).
 */

export const CELL_SIZE = 38;

export const COLOR_META: Record<PlayerColor, ColorMeta> = {
  red: {
    id: 'red',
    label: 'Red',
    armIndex: 0,
    hex: '#ef4444',
    lightHex: '#fee2e2',
    darkHex: '#b91c1c',
    ringHex: '#fca5a5',
    contrastText: '#ffffff',
  },
  green: {
    id: 'green',
    label: 'Green',
    armIndex: 1,
    hex: '#10b981',
    lightHex: '#d1fae5',
    darkHex: '#047857',
    ringHex: '#6ee7b7',
    contrastText: '#ffffff',
  },
  yellow: {
    id: 'yellow',
    label: 'Yellow',
    armIndex: 2,
    hex: '#eab308',
    lightHex: '#fef9c3',
    darkHex: '#a16207',
    ringHex: '#fde047',
    contrastText: '#1e293b',
  },
  blue: {
    id: 'blue',
    label: 'Blue',
    armIndex: 3,
    hex: '#3b82f6',
    lightHex: '#dbeafe',
    darkHex: '#1d4ed8',
    ringHex: '#93c5fd',
    contrastText: '#ffffff',
  },
  purple: {
    id: 'purple',
    label: 'Purple',
    armIndex: 4,
    hex: '#a855f7',
    lightHex: '#f3e8ff',
    darkHex: '#7e22ce',
    ringHex: '#d8b4fe',
    contrastText: '#ffffff',
  },
  orange: {
    id: 'orange',
    label: 'Orange',
    armIndex: 5,
    hex: '#f97316',
    lightHex: '#ffedd5',
    darkHex: '#c2410c',
    ringHex: '#fdba74',
    contrastText: '#ffffff',
  },
};

export const RECOMMENDED_COLOR_SLOTS: Record<number, PlayerColor[]> = {
  2: ['red', 'blue'],
  3: ['red', 'green', 'blue'],
  4: ['red', 'green', 'yellow', 'blue'],
  5: ['red', 'green', 'yellow', 'blue', 'purple'],
  6: [...PLAYER_COLORS],
};

export function resolveBoardFormat(playerCount: number): BoardFormat {
  if (playerCount <= 2) return '2p';
  if (playerCount <= 4) return '4p';
  if (playerCount === 5) return '5p';
  return '6p';
}

export function getActiveArmsForFormat(format: BoardFormat): number[] {
  switch (format) {
    case '2p':
      return [0, 2];
    case '4p':
      return [0, 1, 2, 3];
    case '5p':
      return [0, 1, 2, 3, 4];
    case '6p':
      return [0, 1, 2, 3, 4, 5];
  }
}

function roundPt(x: number, y: number): Point2D {
  return { x: Number(x.toFixed(2)), y: Number(y.toFixed(2)) };
}

function polarToWorld(radius: number, angleDeg: number): Point2D {
  const rad = (angleDeg * Math.PI) / 180;
  return roundPt(radius * Math.sin(rad), -radius * Math.cos(rad));
}

function armPoint(
  armAngleDeg: number,
  armInnerRadius: number,
  transverse: number,
  radialOffset: number
): Point2D {
  const rad = (armAngleDeg * Math.PI) / 180;
  const r = armInnerRadius + radialOffset;
  return roundPt(
    r * Math.sin(rad) + transverse * Math.cos(rad),
    -r * Math.cos(rad) + transverse * Math.sin(rad)
  );
}

function buildSquareSpec(format: '2p' | '4p'): BoardSpec {
  const armCount = 4;
  const armRows = 6;
  const cellsPerArmTrack = 13;
  const mainTrackLength = 52;
  const homeColumnStartStep = 51;
  const finishStep = 56;
  const halfW = (3 * CELL_SIZE) / 2; // 57
  const armInnerRadius = halfW; // 57 (half of central 3x3)
  const activeArmIndices = getActiveArmsForFormat(format);

  const centerPolygon: Point2D[] = [
    roundPt(-halfW, -halfW),
    roundPt(halfW, -halfW),
    roundPt(halfW, halfW),
    roundPt(-halfW, halfW),
  ];

  const armOutlines: Point2D[][] = [];
  const mainTrackCells: BoardCell[] = [];
  const homeColumnCells: BoardCell[][] = [];
  const centerFinishCells: BoardCell[] = [];
  const bases: BaseLayout[] = [];
  const safeTrackIndices = new Set<number>();
  const startTrackIndexByArm: number[] = [];

  const localCoords: Array<{ u: number; v: number }> = [
    { u: -1, v: 0 },
    { u: -1, v: 1 },
    { u: -1, v: 2 },
    { u: -1, v: 3 }, // local 3 = star safe square
    { u: -1, v: 4 },
    { u: -1, v: 5 },
    { u: 0, v: 5 }, // local 6 = outer tip middle
    { u: 1, v: 5 },
    { u: 1, v: 4 }, // local 8 = start square
    { u: 1, v: 3 },
    { u: 1, v: 2 },
    { u: 1, v: 1 },
    { u: 1, v: 0 },
  ];

  for (let arm = 0; arm < armCount; arm++) {
    const angleDeg = arm * 90;
    const startIdx = arm * cellsPerArmTrack + 8;
    const starIdx = arm * cellsPerArmTrack + 3;
    startTrackIndexByArm.push(startIdx);
    safeTrackIndices.add(startIdx);
    safeTrackIndices.add(starIdx);

    armOutlines.push([
      armPoint(angleDeg, armInnerRadius, -halfW, 0),
      armPoint(angleDeg, armInnerRadius, -halfW, armRows * CELL_SIZE),
      armPoint(angleDeg, armInnerRadius, halfW, armRows * CELL_SIZE),
      armPoint(angleDeg, armInnerRadius, halfW, 0),
    ]);

    localCoords.forEach(({ u, v }, localIdx) => {
      const trackIndex = arm * cellsPerArmTrack + localIdx;
      const pos = armPoint(angleDeg, armInnerRadius, u * CELL_SIZE, (v + 0.5) * CELL_SIZE);
      const isStart = localIdx === 8;
      const isSafe = localIdx === 3;
      mainTrackCells.push({
        id: `sq-track-${trackIndex}`,
        x: pos.x,
        y: pos.y,
        armIndex: arm,
        u,
        v,
        angleDeg,
        kind: isStart ? 'start' : isSafe ? 'safe' : 'track',
        trackIndex,
        ownerArmIndex: isStart ? arm : undefined,
      });
    });

    const homeCols: BoardCell[] = [];
    for (let i = 0; i < 5; i++) {
      const v = 4 - i;
      const pos = armPoint(angleDeg, armInnerRadius, 0, (v + 0.5) * CELL_SIZE);
      homeCols.push({
        id: `sq-home-${arm}-${i}`,
        x: pos.x,
        y: pos.y,
        armIndex: arm,
        u: 0,
        v,
        angleDeg,
        kind: 'home_col',
        trackIndex: null,
        ownerArmIndex: arm,
      });
    }
    homeColumnCells.push(homeCols);

    const finishPos = armPoint(angleDeg, 0, 0, CELL_SIZE * 0.95);
    centerFinishCells.push({
      id: `sq-center-${arm}`,
      x: finishPos.x,
      y: finishPos.y,
      armIndex: arm,
      u: 0,
      v: -1,
      angleDeg,
      kind: 'center',
      trackIndex: null,
      ownerArmIndex: arm,
    });

    // 6x6 corner yard clockwise from Arm k
    const cornerSigns: Array<[number, number]> = [
      [1, -1], // 0: Top-Right
      [1, 1],  // 1: Bottom-Right
      [-1, 1], // 2: Bottom-Left
      [-1, -1], // 3: Top-Left
    ];
    const [sx, sy] = cornerSigns[arm];
    const innerEdge = halfW; // 1.5 * CELL_SIZE
    const outerEdge = halfW + armRows * CELL_SIZE; // 7.5 * CELL_SIZE
    const cx = sx * (innerEdge + 3 * CELL_SIZE);
    const cy = sy * (innerEdge + 3 * CELL_SIZE);
    const slotOff = 27;

    const wedgePolygon: Point2D[] = [
      roundPt(sx * innerEdge, sy * innerEdge),
      roundPt(sx * outerEdge, sy * innerEdge),
      roundPt(sx * outerEdge, sy * outerEdge),
      roundPt(sx * innerEdge, sy * outerEdge),
    ];

    bases.push({
      armIndex: arm,
      center: roundPt(cx, cy),
      circleRadius: 74,
      slots: [
        roundPt(cx - slotOff, cy - slotOff),
        roundPt(cx + slotOff, cy - slotOff),
        roundPt(cx - slotOff, cy + slotOff),
        roundPt(cx + slotOff, cy + slotOff),
      ],
      wedgePolygon,
      tabCenter: roundPt(cx, sy * (outerEdge + 13)),
      tabAngleDeg: 0,
      tabFlipText: false,
    });
  }

  const armPaths: Point2D[][] = [];
  for (let arm = 0; arm < armCount; arm++) {
    const startIdx = startTrackIndexByArm[arm];
    const path: Point2D[] = [];
    for (let step = 0; step < homeColumnStartStep; step++) {
      const cell = mainTrackCells[(startIdx + step) % mainTrackLength];
      path.push({ x: cell.x, y: cell.y });
    }
    for (const hc of homeColumnCells[arm]) {
      path.push({ x: hc.x, y: hc.y });
    }
    const fc = centerFinishCells[arm];
    path.push({ x: fc.x, y: fc.y });
    armPaths.push(path);
  }

  return {
    format,
    armCount,
    activeArmIndices,
    cellSize: CELL_SIZE,
    armRows,
    cellsPerArmTrack,
    mainTrackLength,
    homeColumnStartStep,
    finishStep,
    viewBoxHalf: 325,
    centerRadius: halfW,
    centerPolygon,
    armOutlines,
    trapezoids: [],
    mainTrackCells,
    homeColumnCells,
    centerFinishCells,
    bases,
    safeTrackIndices,
    startTrackIndexByArm,
    armPaths,
  };
}

function buildRadialSpec(format: '5p' | '6p'): BoardSpec {
  const armCount = format === '5p' ? 5 : 6;
  const armRows = 5;
  const cellsPerArmTrack = 11;
  const mainTrackLength = armCount * cellsPerArmTrack; // 55 or 66
  const homeColumnStartStep = mainTrackLength - 1; // 54 or 65
  const finishStep = homeColumnStartStep + 5; // 59 or 70
  const halfW = (3 * CELL_SIZE) / 2; // 57
  const stepAngleDeg = 360 / armCount;
  const halfStepRad = Math.PI / armCount;
  const armInnerRadius = halfW / Math.tan(halfStepRad); // 78.45 (5p) or 98.73 (6p)
  const centerApothem = armInnerRadius * 0.56;
  const centerVertexRadius = centerApothem / Math.cos(halfStepRad);
  const activeArmIndices = getActiveArmsForFormat(format);

  const centerPolygon: Point2D[] = [];
  for (let i = 0; i < armCount; i++) {
    centerPolygon.push(polarToWorld(centerVertexRadius, i * stepAngleDeg + stepAngleDeg / 2));
  }

  const armOutlines: Point2D[][] = [];
  const trapezoids: Point2D[][] = [];
  const mainTrackCells: BoardCell[] = [];
  const homeColumnCells: BoardCell[][] = [];
  const centerFinishCells: BoardCell[] = [];
  const bases: BaseLayout[] = [];
  const safeTrackIndices = new Set<number>();
  const startTrackIndexByArm: number[] = [];

  const localCoords: Array<{ u: number; v: number }> = [
    { u: -1, v: 0 },
    { u: -1, v: 1 },
    { u: -1, v: 2 },
    { u: -1, v: 3 }, // local 3 = star safe square
    { u: -1, v: 4 },
    { u: 0, v: 4 }, // local 5 = tip middle (arrow turn-in)
    { u: 1, v: 4 },
    { u: 1, v: 3 }, // local 7 = start square
    { u: 1, v: 2 },
    { u: 1, v: 1 },
    { u: 1, v: 0 },
  ];

  const L = armRows * CELL_SIZE; // 190
  const rIn = (L * Math.sin(halfStepRad) * Math.cos(halfStepRad)) / (1 + Math.sin(halfStepRad));
  const H = L * Math.cos(halfStepRad);
  const apexDist = halfW / Math.sin(halfStepRad); // Distance from (0,0) to arm inner corner
  const baseCenterDist = apexDist + (H - rIn);

  for (let arm = 0; arm < armCount; arm++) {
    const angleDeg = arm * stepAngleDeg;
    const startIdx = arm * cellsPerArmTrack + 7;
    const starIdx = arm * cellsPerArmTrack + 3;
    startTrackIndexByArm.push(startIdx);
    safeTrackIndices.add(startIdx);
    safeTrackIndices.add(starIdx);

    const innerLeft = armPoint(angleDeg, armInnerRadius, -halfW, 0);
    const outerLeft = armPoint(angleDeg, armInnerRadius, -halfW, L);
    const outerRight = armPoint(angleDeg, armInnerRadius, halfW, L);
    const innerRight = armPoint(angleDeg, armInnerRadius, halfW, 0);

    armOutlines.push([innerLeft, outerLeft, outerRight, innerRight]);

    const prevCenterV = centerPolygon[(arm - 1 + armCount) % armCount];
    const currCenterV = centerPolygon[arm];
    trapezoids.push([prevCenterV, innerLeft, innerRight, currCenterV]);

    localCoords.forEach(({ u, v }, localIdx) => {
      const trackIndex = arm * cellsPerArmTrack + localIdx;
      const pos = armPoint(angleDeg, armInnerRadius, u * CELL_SIZE, (v + 0.5) * CELL_SIZE);
      const isStart = localIdx === 7;
      const isSafe = localIdx === 3;
      mainTrackCells.push({
        id: `${format}-track-${trackIndex}`,
        x: pos.x,
        y: pos.y,
        armIndex: arm,
        u,
        v,
        angleDeg,
        kind: isStart ? 'start' : isSafe ? 'safe' : 'track',
        trackIndex,
        ownerArmIndex: isStart ? arm : undefined,
      });
    });

    // 4 rectangular home squares (v = 3..0) + 1 trapezoid cell
    const homeCols: BoardCell[] = [];
    for (let i = 0; i < 4; i++) {
      const v = 3 - i;
      const pos = armPoint(angleDeg, armInnerRadius, 0, (v + 0.5) * CELL_SIZE);
      homeCols.push({
        id: `${format}-home-${arm}-${i}`,
        x: pos.x,
        y: pos.y,
        armIndex: arm,
        u: 0,
        v,
        angleDeg,
        kind: 'home_col',
        trackIndex: null,
        ownerArmIndex: arm,
      });
    }
    const trapMid = polarToWorld((centerApothem + armInnerRadius) / 2, angleDeg);
    homeCols.push({
      id: `${format}-home-${arm}-4`,
      x: trapMid.x,
      y: trapMid.y,
      armIndex: arm,
      u: 0,
      v: -1,
      angleDeg,
      kind: 'trapezoid',
      trackIndex: null,
      ownerArmIndex: arm,
    });
    homeColumnCells.push(homeCols);

    const finishPos = polarToWorld(centerApothem * 0.72, angleDeg);
    centerFinishCells.push({
      id: `${format}-center-${arm}`,
      x: finishPos.x,
      y: finishPos.y,
      armIndex: arm,
      u: 0,
      v: -2,
      angleDeg,
      kind: 'center',
      trackIndex: null,
      ownerArmIndex: arm,
    });

    // Triangular Home Base wedge clockwise from Arm k
    const nextAngleDeg = ((arm + 1) % armCount) * stepAngleDeg;
    const nextOuterLeft = armPoint(nextAngleDeg, armInnerRadius, -halfW, L);
    const bisectorDeg = angleDeg + stepAngleDeg / 2;
    const baseCenter = polarToWorld(baseCenterDist, bisectorDeg);
    const circleRadius = Number((rIn * 0.85).toFixed(2));
    const slotOffset = format === '5p' ? 19 : 18;

    const tabCenter = polarToWorld(apexDist + H + 12, bisectorDeg);
    const normDeg = ((bisectorDeg % 360) + 360) % 360;
    const tabFlipText = normDeg > 95 && normDeg < 265;

    bases.push({
      armIndex: arm,
      center: baseCenter,
      circleRadius,
      slots: [
        roundPt(baseCenter.x - slotOffset, baseCenter.y - slotOffset),
        roundPt(baseCenter.x + slotOffset, baseCenter.y - slotOffset),
        roundPt(baseCenter.x - slotOffset, baseCenter.y + slotOffset),
        roundPt(baseCenter.x + slotOffset, baseCenter.y + slotOffset),
      ],
      wedgePolygon: [innerRight, outerRight, nextOuterLeft],
      tabCenter,
      tabAngleDeg: bisectorDeg,
      tabFlipText,
    });
  }

  const armPaths: Point2D[][] = [];
  for (let arm = 0; arm < armCount; arm++) {
    const startIdx = startTrackIndexByArm[arm];
    const path: Point2D[] = [];
    for (let step = 0; step < homeColumnStartStep; step++) {
      const cell = mainTrackCells[(startIdx + step) % mainTrackLength];
      path.push({ x: cell.x, y: cell.y });
    }
    for (const hc of homeColumnCells[arm]) {
      path.push({ x: hc.x, y: hc.y });
    }
    const fc = centerFinishCells[arm];
    path.push({ x: fc.x, y: fc.y });
    armPaths.push(path);
  }

  return {
    format,
    armCount,
    activeArmIndices,
    cellSize: CELL_SIZE,
    armRows,
    cellsPerArmTrack,
    mainTrackLength,
    homeColumnStartStep,
    finishStep,
    viewBoxHalf: 325,
    centerRadius: centerVertexRadius,
    centerPolygon,
    armOutlines,
    trapezoids,
    mainTrackCells,
    homeColumnCells,
    centerFinishCells,
    bases,
    safeTrackIndices,
    startTrackIndexByArm,
    armPaths,
  };
}

export const BOARD_SPECS: Record<BoardFormat, BoardSpec> = {
  '2p': buildSquareSpec('2p'),
  '4p': buildSquareSpec('4p'),
  '5p': buildRadialSpec('5p'),
  '6p': buildRadialSpec('6p'),
};

export function getBoardSpec(format: BoardFormat): BoardSpec {
  return BOARD_SPECS[format];
}

export function getTrackIndexForStep(
  format: BoardFormat,
  armIndex: number,
  step: number
): number | null {
  const spec = BOARD_SPECS[format];
  if (step < 0 || step >= spec.homeColumnStartStep) {
    return null;
  }
  const startIdx = spec.startTrackIndexByArm[armIndex];
  return (startIdx + step) % spec.mainTrackLength;
}

export function getTokenCoordinates(
  format: BoardFormat,
  armIndex: number,
  tokenIndex: number,
  step: number
): Point2D {
  const spec = BOARD_SPECS[format];
  const base = spec.bases[armIndex];
  if (step < 0) {
    return base?.slots[tokenIndex] ?? base?.center ?? { x: 0, y: 0 };
  }
  const clampedStep = Math.min(spec.finishStep, Math.max(0, step));
  return spec.armPaths[armIndex]?.[clampedStep] ?? { x: 0, y: 0 };
}
