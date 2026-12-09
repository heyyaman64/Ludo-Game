export const PLAYER_COLORS = [
  'red',
  'green',
  'yellow',
  'blue',
  'purple',
  'orange',
] as const;

export type PlayerColor = (typeof PLAYER_COLORS)[number];

export const BOARD_FORMATS = ['2p', '4p', '5p', '6p'] as const;
export type BoardFormat = (typeof BOARD_FORMATS)[number];

export interface ColorMeta {
  id: PlayerColor;
  label: string;
  armIndex: number;
  hex: string;
  lightHex: string;
  darkHex: string;
  ringHex: string;
  contrastText: string;
}

export interface Point2D {
  x: number;
  y: number;
}

export type CellKind = 'track' | 'start' | 'safe' | 'home_col' | 'trapezoid' | 'center';

export interface BoardCell {
  id: string;
  x: number;
  y: number;
  armIndex: number;
  /** Local grid coordinates inside arm: u in {-1, 0, 1}, v in {0..5} */
  u: number;
  v: number;
  /** Rotation angle of the arm in degrees (0 = top/upward) */
  angleDeg: number;
  kind: CellKind;
  /** Main track index if on main track, otherwise null */
  trackIndex: number | null;
  /** Arm index owning this start square / home column / center */
  ownerArmIndex?: number;
}

export interface BaseLayout {
  armIndex: number;
  center: Point2D;
  circleRadius: number;
  slots: Point2D[];
  wedgePolygon: Point2D[];
  tabCenter: Point2D;
  tabAngleDeg: number;
  /** Whether text inside tab should be flipped 180° for upright readability */
  tabFlipText: boolean;
}

export interface BoardSpec {
  format: BoardFormat;
  armCount: number;
  activeArmIndices: number[];
  cellSize: number;
  armRows: number;
  cellsPerArmTrack: number;
  mainTrackLength: number;
  homeColumnStartStep: number;
  finishStep: number;
  viewBoxHalf: number;
  centerRadius: number;
  centerPolygon: Point2D[];
  armOutlines: Point2D[][];
  trapezoids: Point2D[][];
  mainTrackCells: BoardCell[];
  homeColumnCells: BoardCell[][];
  centerFinishCells: BoardCell[];
  bases: BaseLayout[];
  safeTrackIndices: Set<number>;
  startTrackIndexByArm: number[];
  armPaths: Point2D[][];
}

export interface TokenState {
  /** 0..3 within a player's set */
  index: number;
  color: PlayerColor;
  /**
   * -1 = in Home Base (Yard)
   * 0 = Start Square
   * 1..homeColumnStartStep-1 = Main Track
   * homeColumnStartStep..finishStep-1 = Home Column
   * finishStep = Final Home (Center Finish)
   */
  step: number;
}

export const MAX_PLAYER_LIVES = 6;

export interface Player {
  id: string;
  name: string;
  color: PlayerColor;
  /** Assigned radial arm index on the active BoardFormat */
  armIndex: number;
  isHost: boolean;
  connected: boolean;
  disconnectedAt: number | null;
  /** Whether player currently has live voice chat mic enabled */
  micOn: boolean;
  /** Remaining missed-turn lives (starts at 6; auto-exits at 0) */
  lives: number;
  /** Rank when finished (1 = 1st place, etc.), or null if still playing */
  rank: number | null;
  tokens: TokenState[];
}

export interface RoomSettings {
  /** Max players allowed (2, 4, 5, or 6) */
  maxPlayers: number;
  /** Bonus turn on capture or reaching center home */
  bonusTurnOnCaptureOrHome: boolean;
  /** Turn timeout in seconds (e.g. 30) */
  turnTimerSeconds: number;
}

export type GamePhase = 'lobby' | 'playing' | 'finished';
export type TurnPhase = 'awaiting_roll' | 'awaiting_move' | 'resolving';

export interface LogEntry {
  id: string;
  timestamp: number;
  type: 'info' | 'roll' | 'move' | 'capture' | 'home' | 'bonus' | 'penalty' | 'win' | 'system';
  message: string;
  color?: PlayerColor;
}

export interface MoveOption {
  tokenIndex: number;
  fromStep: number;
  toStep: number;
  stepsTraversed: number[];
  wouldCapture: boolean;
  wouldReachHome: boolean;
}

export interface LastMoveEvent {
  id: string;
  playerId: string;
  color: PlayerColor;
  tokenIndex: number;
  fromStep: number;
  toStep: number;
  diceValue: number;
  capturedTokens: Array<{ playerId: string; color: PlayerColor; tokenIndex: number; atStep: number }>;
  reachedHome: boolean;
  grantedBonusTurn: boolean;
  timestamp: number;
}

export interface RoomState {
  code: string;
  phase: GamePhase;
  boardFormat: BoardFormat;
  settings: RoomSettings;
  players: Player[];
  currentTurnPlayerId: string | null;
  turnPhase: TurnPhase;
  diceValue: number | null;
  turnExpiresAt: number | null;
  consecutiveSixes: number;
  validMoves: MoveOption[];
  winners: string[];
  logs: LogEntry[];
  lastMove: LastMoveEvent | null;
  seq: number;
}

export interface CreateRoomPayload {
  playerName: string;
  playerToken: string;
}

export interface JoinRoomPayload {
  code: string;
  playerName: string;
  playerToken: string;
}

export interface RoomActionResponse {
  ok: boolean;
  error?: string;
  code?: string;
  playerId?: string;
  room?: RoomState;
}

export interface VoiceSignalData {
  type: 'offer' | 'answer' | 'ice';
  sdp?: { type: string; sdp?: string };
  candidate?: {
    candidate?: string;
    sdpMid?: string | null;
    sdpMLineIndex?: number | null;
    usernameFragment?: string | null;
  };
}

export const STICKER_CATALOG = [
  { id: 'flower', emoji: '🌸', label: 'Flower' },
  { id: 'rose', emoji: '🌹', label: 'Rose' },
  { id: 'kiss', emoji: '😘', label: 'Kiss' },
  { id: 'heart', emoji: '❤️', label: 'Heart' },
  { id: 'hug', emoji: '🤗', label: 'Hug' },
  { id: 'clap', emoji: '👏', label: 'Clap' },
  { id: 'fire', emoji: '🔥', label: 'Fire' },
  { id: 'crown', emoji: '👑', label: 'Crown' },
  { id: 'laugh', emoji: '😂', label: 'Laugh' },
  { id: 'wink', emoji: '😉', label: 'Wink' },
  { id: 'party', emoji: '🎉', label: 'Party' },
  { id: 'coffee', emoji: '☕', label: 'Chai' },
] as const;

export type StickerId = (typeof STICKER_CATALOG)[number]['id'];

export interface GiftStickerEvent {
  id: string;
  fromPlayerId: string;
  fromName: string;
  targetPlayerId: string;
  stickerId: StickerId;
  timestamp: number;
}

export interface ServerToClientEvents {
  'room:state': (state: RoomState) => void;
  'room:kicked': (payload: { reason: string }) => void;
  'room:auto_exited': (payload: { reason: string }) => void;
  'room:closed': (payload: { reason: string }) => void;
  'game:dice_rolled': (payload: {
    playerId: string;
    color: PlayerColor;
    value: number;
    consecutiveSixes: number;
    cancelled: boolean;
  }) => void;
  'game:token_moved': (event: LastMoveEvent) => void;
  'voice:signal': (payload: { fromPlayerId: string; signal: VoiceSignalData }) => void;
  'gift:received': (event: GiftStickerEvent) => void;
  'error:toast': (payload: { message: string }) => void;
}

export interface ClientToServerEvents {
  'room:create': (
    payload: CreateRoomPayload,
    ack: (res: RoomActionResponse) => void
  ) => void;
  'room:join': (
    payload: JoinRoomPayload,
    ack: (res: RoomActionResponse) => void
  ) => void;
  'room:leave': (ack?: () => void) => void;
  'room:select_color': (
    payload: { color: PlayerColor },
    ack?: (res: { ok: boolean; error?: string }) => void
  ) => void;
  'room:update_settings': (
    payload: Partial<RoomSettings>,
    ack?: (res: { ok: boolean; error?: string }) => void
  ) => void;
  'room:kick': (
    payload: { targetPlayerId: string },
    ack?: (res: { ok: boolean; error?: string }) => void
  ) => void;
  'game:start': (ack?: (res: { ok: boolean; error?: string }) => void) => void;
  'game:roll_dice': (ack?: (res: { ok: boolean; error?: string }) => void) => void;
  'game:move_token': (
    payload: { tokenIndex: number },
    ack?: (res: { ok: boolean; error?: string }) => void
  ) => void;
  'game:play_again': (ack?: (res: { ok: boolean; error?: string }) => void) => void;
  'voice:set_state': (payload: { enabled: boolean }) => void;
  'voice:signal': (payload: { targetPlayerId: string; signal: VoiceSignalData }) => void;
  'gift:send': (
    payload: { targetPlayerId: string; stickerId: StickerId },
    ack?: (res: { ok: boolean; error?: string }) => void
  ) => void;
}
