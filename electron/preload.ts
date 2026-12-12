import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppSettings,
  AugmentOverlayState,
  CacheStats,
  ChampionDetailData,
  ChampionSummary,
  ChampSelectState,
  GameConnectionStatus,
  HotkeyConfig,
  HotkeyRegistrationStatus,
  LoadingOverlayState,
  MatchPlayersState,
  UpdateState,
} from '../shared/types';

export interface LolHelperApi {
  // Initial fetches & queries
  getStatus: () => Promise<GameConnectionStatus>;
  getSettings: () => Promise<AppSettings>;
  getChampSelectState: () => Promise<ChampSelectState>;
  getOverlayState: () => Promise<AugmentOverlayState>;
  getLoadingOverlayState: () => Promise<LoadingOverlayState>;
  getChampionSummaries: (force?: boolean) => Promise<ChampionSummary[]>;
  getChampionDetail: (championId: number, force?: boolean) => Promise<ChampionDetailData | null>;

  // Actions
  selectPreviewChampion: (championId: number) => Promise<ChampionDetailData | null>;
  scanNow: () => Promise<void>;
  hideOverlay: () => Promise<void>;
  toggleGuideDrawer: (open?: boolean) => Promise<boolean>;
  setAutoDetect: (enabled: boolean) => Promise<boolean>;
  saveHotkeys: (hotkeys: HotkeyConfig) => Promise<{
    hotkeys: HotkeyConfig;
    status: HotkeyRegistrationStatus;
  }>;
  getHotkeyStatus: () => Promise<HotkeyRegistrationStatus>;
  minimizeChampWindow: () => Promise<void>;

  // Cache management
  getCacheStats: () => Promise<CacheStats>;
  clearRankingCache: () => Promise<CacheStats>;
  clearAllCache: () => Promise<CacheStats>;

  // Match history (20 games, 30-min cache)
  getMatchPlayers: (force?: boolean) => Promise<MatchPlayersState>;

  // Auto-updater
  getUpdateState: () => Promise<UpdateState>;
  setUpdateServerUrl: (url: string) => Promise<UpdateState>;
  checkForUpdates: () => Promise<UpdateState>;
  downloadUpdate: () => Promise<UpdateState>;
  quitAndInstall: () => Promise<void>;

  // Demo mode (test without launching LOL)
  triggerDemoChampSelect: () => Promise<void>;
  triggerDemoAugmentOverlay: (championId?: number) => Promise<void>;
  stopDemo: () => Promise<void>;

  // Subscriptions
  onStatusUpdate: (cb: (status: GameConnectionStatus) => void) => () => void;
  onChampSelectUpdate: (cb: (state: ChampSelectState) => void) => () => void;
  onOverlayUpdate: (cb: (state: AugmentOverlayState) => void) => () => void;
  onLoadingOverlayUpdate: (cb: (state: LoadingOverlayState) => void) => () => void;
  onGuideToggle: (
    cb: (payload: { open: boolean; detail: ChampionDetailData | null; tab?: 'guide' | 'match' }) => void,
  ) => () => void;
  onUpdateState: (cb: (state: UpdateState) => void) => () => void;
}

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const api: LolHelperApi = {
  getStatus: () => ipcRenderer.invoke('app:getStatus'),
  getSettings: () => ipcRenderer.invoke('app:getSettings'),
  getChampSelectState: () => ipcRenderer.invoke('champ:getState'),
  getOverlayState: () => ipcRenderer.invoke('overlay:getState'),
  getLoadingOverlayState: () => ipcRenderer.invoke('overlay:getLoadingState'),
  getChampionSummaries: (force = false) => ipcRenderer.invoke('data:getSummaries', force),
  getChampionDetail: (championId, force = false) =>
    ipcRenderer.invoke('data:getChampionDetail', championId, force),

  selectPreviewChampion: (championId) => ipcRenderer.invoke('champ:selectPreview', championId),
  scanNow: () => ipcRenderer.invoke('overlay:scanNow'),
  hideOverlay: () => ipcRenderer.invoke('overlay:hide'),
  toggleGuideDrawer: (open) => ipcRenderer.invoke('overlay:toggleGuide', open),
  setAutoDetect: (enabled) => ipcRenderer.invoke('settings:setAutoDetect', enabled),
  saveHotkeys: (hotkeys) => ipcRenderer.invoke('settings:saveHotkeys', hotkeys),
  getHotkeyStatus: () => ipcRenderer.invoke('settings:getHotkeyStatus'),
  minimizeChampWindow: () => ipcRenderer.invoke('window:hideChampSelect'),

  getCacheStats: () => ipcRenderer.invoke('cache:getStats'),
  clearRankingCache: () => ipcRenderer.invoke('cache:clearRanking'),
  clearAllCache: () => ipcRenderer.invoke('cache:clearAll'),

  getMatchPlayers: (force = false) => ipcRenderer.invoke('match:getPlayers', force),

  getUpdateState: () => ipcRenderer.invoke('updater:getState'),
  setUpdateServerUrl: (url) => ipcRenderer.invoke('updater:setServerUrl', url),
  checkForUpdates: () => ipcRenderer.invoke('updater:check'),
  downloadUpdate: () => ipcRenderer.invoke('updater:download'),
  quitAndInstall: () => ipcRenderer.invoke('updater:install'),

  triggerDemoChampSelect: () => ipcRenderer.invoke('demo:champSelect'),
  triggerDemoAugmentOverlay: (championId) => ipcRenderer.invoke('demo:augmentOverlay', championId),
  stopDemo: () => ipcRenderer.invoke('demo:stop'),

  onStatusUpdate: (cb) => subscribe('event:status', cb),
  onChampSelectUpdate: (cb) => subscribe('event:champSelect', cb),
  onOverlayUpdate: (cb) => subscribe('event:overlay', cb),
  onLoadingOverlayUpdate: (cb) => subscribe('event:loadingOverlay', cb),
  onGuideToggle: (cb) => subscribe('event:guideToggle', cb),
  onUpdateState: (cb) => subscribe('event:updateState', cb),
};

contextBridge.exposeInMainWorld('lolHelper', api);
