export type Rarity = 1 | 4 | 8; // 1=白银, 4=黄金, 8=棱彩

export interface ChampionMeta {
  id: number;
  key: string; // e.g. "Yasuo"
  name: string; // 中文称号 e.g. "疾风剑豪"
  title: string; // 中文名 e.g. "亚索"
  icon: string;
}

export interface ItemMeta {
  id: number;
  name: string;
  icon: string;
}

export interface OpggTier {
  champion_id: number;
  tier: number; // 0=OP, 1=T1, 2=T2, 3=T3, 4=T4, 5=T5
  rank: number;
}

export interface CnTier {
  championId: number;
  winRate: number; // 0-100
  pickRate: number; // 0-100
  rank: number;
  tier: string; // e.g. "T0", "T1"
}

export interface ChampionSummary {
  championId: number;
  key: string;
  name: string; // 常用称呼，如 亚索
  title: string; // 如 疾风剑豪
  icon: string;
  opggTier?: number;
  opggRank?: number;
  cnWinRate?: number;
  cnPickRate?: number;
  cnRank?: number;
}

export interface OpggAugmentMeta {
  id: number;
  name: string;
  key: string;
  largeIcon: string;
  smallIcon: string;
  rarity: Rarity | number;
  desc: string;
  tooltip?: string;
}

export interface OpggAugmentStat {
  id: number;
  tier: number; // 0=OP, 1=T1, 2=T2, 3=T3, 4=T4, 5=T5
  performance: number; // 综合表现分
  popular: number; // 选择占比 %
}

export interface CnAugmentStat {
  id: number;
  grade: string;
  value: number;
}

export interface AugmentView {
  id: number;
  name: string;
  key: string;
  largeIcon: string;
  smallIcon: string;
  rarity: Rarity;
  desc: string;
  tier: number;
  performance: number;
  popular: number;
  rarityRank: number; // 同稀有度内排名 (1-based)
  rarityTotal: number; // 同稀有度总数
  cnGrade?: string;
  cnValue?: number;
}

export interface CnBuild {
  startingItems: number[];
  coreItems: number[];
  boots: number[];
  skillOrder: string[];
  skillPriority: string[];
  augments: CnAugmentStat[];
}

export interface ChampionDetailData {
  champion: ChampionSummary;
  augments: AugmentView[];
  cnBuild: CnBuild | null;
  itemsById: Record<number, ItemMeta>;
  updatedAt: number;
  patch: string;
}

export type RecommendationBadge = 'best' | 'strong' | 'niche' | 'normal' | 'avoid';

export interface EvaluatedAugmentCard {
  slotIndex: number;
  overlayBox?: NormalizedBox;
  augment: AugmentView | null;
  matchedBy: 'icon' | 'ocr' | 'demo' | 'none';
  confidence: number;
  isBestPick: boolean;
  badge: RecommendationBadge;
  badgeLabel: string;
  reason: string;
  subMetrics: string;
}

export interface AugmentOverlayState {
  visible: boolean;
  scanning?: boolean;
  champion: ChampionSummary | null;
  cards: EvaluatedAugmentCard[];
  detectedAt: number;
  source: 'auto' | 'manual' | 'demo';
  calibration: CalibrationConfig;
}

export interface ChampSelectState {
  active: boolean;
  isDemo?: boolean;
  myChampionId: number | null;
  myChampion: ChampionSummary | null;
  /** Center 2-3 ARAM Mayhem champion cards sorted by win rate (for panel list) */
  cardChampions: ChampionSummary[];
  /** Center 2-3 champion cards in exact LCU visual slot order (for client overlay) */
  cardsOrdered: ChampionSummary[];
  /** Bench champions sorted by win rate (for panel list) */
  benchChampions: ChampionSummary[];
  /** Bench champions in exact LCU left-to-right slot order (for client overlay) */
  benchOrdered: ChampionSummary[];
  teammateChampionIds: number[];
  selectedPreview: ChampionDetailData | null;
  lcuConnected: boolean;
}

export interface GameConnectionStatus {
  isAdmin: boolean;
  lcuConnected: boolean;
  lcuNeedsAdmin: boolean;
  liveClientConnected: boolean;
  currentChampionId: number | null;
  currentChampionName: string | null;
  detectorState: 'idle' | 'watching' | 'active' | 'paused';
  patch: string;
}

export interface NormalizedBox {
  x: number; // 0..1 relative to screen width
  y: number; // 0..1 relative to screen height
  w: number; // 0..1 relative to screen width
  h: number; // 0..1 relative to screen height
}

export interface CalibrationConfig {
  /** 3 augment card icon boxes (normalized 0..1) */
  iconBoxes: [NormalizedBox, NormalizedBox, NormalizedBox];
  /** 3 augment card title OCR boxes (normalized 0..1) */
  titleBoxes: [NormalizedBox, NormalizedBox, NormalizedBox];
  /** 3 overlay badge anchor positions above each card (normalized 0..1) */
  overlayAnchors: [NormalizedBox, NormalizedBox, NormalizedBox];
}

export interface CacheStats {
  totalBytes: number;
  staticBytes: number;
  rankingBytes: number;
  iconBytes: number;
  fileCount: number;
  patch: string;
  cacheDir: string;
}

export interface HotkeyConfig {
  toggleGuide: string;
}

export interface HotkeyRegistrationStatus {
  toggleGuide: boolean;
}

export interface UpdateState {
  status:
    | 'idle'
    | 'checking'
    | 'available'
    | 'downloading'
    | 'downloaded'
    | 'not-available'
    | 'error'
    | 'dev';
  currentVersion: string;
  latestVersion?: string;
  percent?: number;
  message?: string;
  updateServerUrl: string;
}

export interface PlayerRecentGame {
  gameId: number;
  championId: number;
  championName: string;
  championIcon: string;
  win: boolean;
  kills: number;
  deaths: number;
  assists: number;
  queueLabel: string;
}

export interface PlayerMatchSummary {
  puuid: string;
  displayName: string; // e.g. 昵称#12345
  championId: number;
  championName: string;
  championIcon: string;
  isMe: boolean;
  rankText: string; // e.g. 翡翠 IV / 未定级
  wins: number;
  losses: number;
  totalGames: number;
  winRate: number | null; // 0-100
  avgKills: number;
  avgDeaths: number;
  avgAssists: number;
  kda: number;
  streak: number; // >0 win streak, <0 loss streak
  recentOutcomes: boolean[]; // newest first, up to 20 ARAM/KIWI games
  recentGames: PlayerRecentGame[];
  /** Premade squad ID within the same team (1 = 车队A, 2 = 车队B) */
  premadeGroup?: number;
  premadeSize?: number;
  privacyHidden: boolean;
  cachedAt: number;
}

export interface MatchPlayersState {
  phase: 'idle' | 'champselect' | 'ingame';
  allyTeam: PlayerMatchSummary[];
  enemyTeam: PlayerMatchSummary[];
  /** Exact loading-screen top row (Blue / teamOne) and bottom row (Red / teamTwo) */
  topRowTeam: PlayerMatchSummary[];
  bottomRowTeam: PlayerMatchSummary[];
  /** True when topRowTeam/bottomRowTeam order was aligned with Live Client playerlist */
  liveOrderSynced?: boolean;
  allyAvgWinRate: number | null;
  enemyAvgWinRate: number | null;
  updatedAt: number;
  error?: string;
}

export interface LoadingOverlayState {
  visible: boolean;
  data: MatchPlayersState | null;
}

export interface AppSettings {
  settingsVersion?: number;
  champSelectBounds: { x: number; y: number; width: number; height: number } | null;
  calibration: CalibrationConfig;
  autoDetectEnabled: boolean;
  hotkeys: HotkeyConfig;
  updateServerUrl: string;
}
