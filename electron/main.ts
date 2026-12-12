import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  Tray,
} from 'electron';
import type {
  AugmentOverlayState,
  ChampionDetailData,
  ChampionSummary,
  ChampSelectState,
  GameConnectionStatus,
  HotkeyConfig,
  HotkeyRegistrationStatus,
  LoadingOverlayState,
} from '../shared/types';
import { SettingsStore } from './config/settingsStore';
import { DataService } from './data/dataService';
import { evaluateAugmentTriple, type RawDetectedSlot } from './data/reasonEngine';
import { IconMatcher } from './game/iconMatcher';
import { LcuClient, type LcuChampSelectSnapshot } from './game/lcuClient';
import { LiveClient, type LiveGameSnapshot } from './game/liveClient';
import { MatchHistoryService } from './game/matchHistoryService';
import { NativeHotkeyWatcher, type HotkeyAction } from './game/nativeHotkeyWatcher';
import { ScreenDetector } from './game/screenDetector';
import { getForegroundKind, getLeagueClientRect, stopWinOcr, warmupWinOcr } from './game/winOcr';
import { ensureLolHAppIcon, getCachedAppIconSync } from './ui/appIcon';
import { AppUpdater } from './updater/autoUpdater';

const isDev = Boolean(process.env.VITE_DEV_SERVER_URL);
const devUrl = process.env.VITE_DEV_SERVER_URL ?? '';

let overlayWin: BrowserWindow | null = null;
let guideWin: BrowserWindow | null = null;
let champOverlayWin: BrowserWindow | null = null;
let champWin: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let champTrackTimer: NodeJS.Timeout | null = null;
let lastChampBoundsKey = '';

let settingsStore: SettingsStore;
let dataService: DataService;
let iconMatcher: IconMatcher;
let lcuClient: LcuClient;
let liveClient: LiveClient;
let matchHistoryService: MatchHistoryService;
let screenDetector: ScreenDetector;
let nativeHotkeyWatcher: NativeHotkeyWatcher;
let appUpdater: AppUpdater;
const lastHotkeyAt: Record<HotkeyAction, number> = {
  toggleGuide: 0,
};

let guideOpen = false;
let loadingShownForCurrentMatch = false;
let loadingOrderSynced = false;
let matchHasStarted = false;
let wasInGame = false;
let loadingOverlayState: LoadingOverlayState = { visible: false, data: null };
let zOrderTimer: NodeJS.Timeout | null = null;
let hotkeyStatus: HotkeyRegistrationStatus = {
  toggleGuide: false,
};

/**
 * Keep overlay/guide windows permanently shown at opacity=1 in DWM topmost layer.
 * When "hidden", React renders null (fully transparent) + setIgnoreMouseEvents(true).
 * Avoids both Windows DirectFlip hide/show bugs and Electron's setOpacity(0) bug on transparent windows.
 */
function showOverlayWindow(win: BrowserWindow | null, interactive: boolean): void {
  if (!win || win.isDestroyed()) return;
  win.setIgnoreMouseEvents(!interactive, interactive ? undefined : { forward: true });
  if (!win.isVisible()) {
    win.showInactive();
  }
  // Toggle false -> true forces Win32 SetWindowPos(HWND_TOPMOST, SWP_NOACTIVATE) to re-insert ABOVE LOL's topmost borderless window without stealing focus!
  win.setAlwaysOnTop(false);
  win.setAlwaysOnTop(true, 'screen-saver');
  win.moveTop();
}

function hideOverlayWindow(win: BrowserWindow | null): void {
  if (!win || win.isDestroyed()) return;
  win.setIgnoreMouseEvents(true, { forward: true });
  if (win === guideWin && win.isVisible()) {
    win.hide();
  }
}

let zOrderCheckInFlight = false;
let overlaysSuppressedByAltTab = false;

function syncZOrderKeepAlive(): void {
  const anyVisible = overlayState.visible || loadingOverlayState.visible || guideOpen;
  if (anyVisible && !zOrderTimer) {
    zOrderTimer = setInterval(() => {
      if (zOrderCheckInFlight) return;
      zOrderCheckInFlight = true;
      void getForegroundKind()
        .then((fg) => {
          const onLol = fg === 'game' || fg === 'self';
          if (!onLol) {
            overlaysSuppressedByAltTab = true;
            if (overlayWin && !overlayWin.isDestroyed()) {
              overlayWin.setAlwaysOnTop(false);
              if (overlayWin.isVisible()) overlayWin.hide();
            }
            if (guideWin && !guideWin.isDestroyed()) {
              guideWin.setAlwaysOnTop(false);
              if (guideWin.isVisible()) guideWin.hide();
            }
            return;
          }

          // Foreground is LOL game (or our own helper window) -> keep overlays above LOL
          const restoring = overlaysSuppressedByAltTab;
          overlaysSuppressedByAltTab = false;

          if (overlayState.visible || loadingOverlayState.visible) {
            if (overlayWin && !overlayWin.isDestroyed()) {
              if (restoring || !overlayWin.isVisible()) {
                showOverlayWindow(overlayWin, false);
              } else {
                overlayWin.setAlwaysOnTop(false);
                overlayWin.setAlwaysOnTop(true, 'screen-saver');
              }
            }
          }
          if (guideOpen && guideWin && !guideWin.isDestroyed()) {
            if (restoring || !guideWin.isVisible()) {
              showOverlayWindow(guideWin, true);
            } else {
              guideWin.setAlwaysOnTop(false);
              guideWin.setAlwaysOnTop(true, 'screen-saver');
            }
          }
        })
        .catch(() => {})
        .finally(() => {
          zOrderCheckInFlight = false;
        });
    }, 350);
  } else if (!anyVisible && zOrderTimer) {
    clearInterval(zOrderTimer);
    zOrderTimer = null;
    overlaysSuppressedByAltTab = false;
  }
}

let statusState: GameConnectionStatus = {
  isAdmin: false,
  lcuConnected: false,
  lcuNeedsAdmin: false,
  liveClientConnected: false,
  currentChampionId: null,
  currentChampionName: null,
  detectorState: 'idle',
  patch: '',
};

let logFilePath = '';
function writeLog(msg: string): void {
  if (!logFilePath) return;
  try {
    fs.appendFileSync(logFilePath, `[${new Date().toISOString()}] ${msg}\n`, 'utf-8');
  } catch {
    // ignore
  }
}

function checkIsAdmin(): boolean {
  if (process.platform !== 'win32') return false;
  try {
    execSync('net session', { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

let champSelectState: ChampSelectState = {
  active: false,
  isDemo: false,
  myChampionId: null,
  myChampion: null,
  cardChampions: [],
  cardsOrdered: [],
  benchChampions: [],
  benchOrdered: [],
  teammateChampionIds: [],
  selectedPreview: null,
  lcuConnected: false,
};

let overlayState: AugmentOverlayState;

function rendererUrl(mode: 'overlay' | 'guide' | 'champoverlay' | 'champselect'): string {
  if (isDev) {
    return `${devUrl}/?mode=${mode}`;
  }
  const indexPath = path.join(__dirname, '..', 'dist', 'index.html');
  return `${pathToFileURL(indexPath).href}?mode=${mode}`;
}

function createTrayIcon(): Electron.NativeImage {
  return getCachedAppIconSync(dataService.cache);
}

function broadcast(channel: string, payload: unknown): void {
  if (overlayWin && !overlayWin.isDestroyed()) {
    overlayWin.webContents.send(channel, payload);
  }
  if (guideWin && !guideWin.isDestroyed()) {
    guideWin.webContents.send(channel, payload);
  }
  if (champOverlayWin && !champOverlayWin.isDestroyed()) {
    champOverlayWin.webContents.send(channel, payload);
  }
  if (champWin && !champWin.isDestroyed()) {
    champWin.webContents.send(channel, payload);
  }
}

function syncOverlayInteractivity(): void {
  if (!overlayWin || overlayWin.isDestroyed()) return;
  if (overlayState.visible || loadingOverlayState.visible) {
    showOverlayWindow(overlayWin, false);
  } else {
    hideOverlayWindow(overlayWin);
  }
  syncZOrderKeepAlive();
}

function setLoadingOverlay(next: LoadingOverlayState): void {
  loadingOverlayState = next;
  broadcast('event:loadingOverlay', loadingOverlayState);
  syncOverlayInteractivity();
}

function createOverlayWindow(): void {
  const primary = screen.getPrimaryDisplay();
  // Height - 1px is the standard Windows DWM workaround so frameless transparent windows never conflict with borderless fullscreen games
  overlayWin = new BrowserWindow({
    x: primary.bounds.x,
    y: primary.bounds.y,
    width: primary.bounds.width,
    height: Math.max(200, primary.bounds.height - 1),
    title: '',
    alwaysOnTop: true,
    transparent: true,
    frame: false,
    thickFrame: false,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    hasShadow: false,
    focusable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  overlayWin.setAlwaysOnTop(true, 'screen-saver', 1);
  overlayWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlayWin.setIgnoreMouseEvents(true, { forward: true });
  overlayWin.once('ready-to-show', () => {
    overlayWin?.showInactive();
    overlayWin?.setAlwaysOnTop(true, 'screen-saver', 1);
  });
  void overlayWin.loadURL(rendererUrl('overlay'));
}

function createGuideWindow(): void {
  const primary = screen.getPrimaryDisplay();
  const width = 350;
  const height = Math.min(700, primary.bounds.height - 80);
  const x = primary.bounds.x + primary.bounds.width - width - 16;
  const y = primary.bounds.y + Math.round((primary.bounds.height - height) / 2);

  guideWin = new BrowserWindow({
    x,
    y,
    width,
    height,
    title: '',
    alwaysOnTop: true,
    transparent: true,
    frame: false,
    thickFrame: false,
    resizable: false,
    skipTaskbar: true,
    hasShadow: false,
    focusable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  guideWin.setAlwaysOnTop(true, 'screen-saver', 1);
  guideWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  guideWin.setIgnoreMouseEvents(true, { forward: true });
  guideWin.once('ready-to-show', () => {
    guideWin?.showInactive();
    guideWin?.setAlwaysOnTop(true, 'screen-saver', 1);
  });
  void guideWin.loadURL(rendererUrl('guide'));
}

function createChampOverlayWindow(): void {
  champOverlayWin = new BrowserWindow({
    x: 0,
    y: 0,
    width: 1280,
    height: 720,
    title: '',
    alwaysOnTop: true,
    transparent: true,
    frame: false,
    thickFrame: false,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    hasShadow: false,
    focusable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  champOverlayWin.setAlwaysOnTop(true, 'floating');
  champOverlayWin.setIgnoreMouseEvents(true, { forward: true });
  void champOverlayWin.loadURL(rendererUrl('champoverlay'));
}

async function syncChampOverlayPosition(): Promise<void> {
  if (!champOverlayWin || champOverlayWin.isDestroyed()) return;
  if (!champSelectState.active || statusState.liveClientConnected) {
    if (champOverlayWin.isVisible()) champOverlayWin.hide();
    lastChampBoundsKey = '';
    return;
  }

  const rect = await getLeagueClientRect().catch(() => null);
  if (!rect || !rect.visible) {
    if (champOverlayWin.isVisible()) champOverlayWin.hide();
    lastChampBoundsKey = '';
    return;
  }

  const dip = screen.screenToDipRect(null, {
    x: rect.x,
    y: rect.y,
    width: rect.w,
    height: rect.h,
  });

  const key = `${dip.x},${dip.y},${dip.width},${dip.height}`;
  if (key !== lastChampBoundsKey) {
    lastChampBoundsKey = key;
    champOverlayWin.setBounds(dip);
  }
  if (!champOverlayWin.isVisible()) {
    champOverlayWin.showInactive();
    champOverlayWin.setAlwaysOnTop(false);
    champOverlayWin.setAlwaysOnTop(true, 'floating');
  }
}

function setChampOverlayTracking(active: boolean): void {
  if (active && !champTrackTimer) {
    void syncChampOverlayPosition();
    champTrackTimer = setInterval(() => void syncChampOverlayPosition(), 350);
  } else if (!active && champTrackTimer) {
    clearInterval(champTrackTimer);
    champTrackTimer = null;
    lastChampBoundsKey = '';
    if (champOverlayWin && !champOverlayWin.isDestroyed() && champOverlayWin.isVisible()) {
      champOverlayWin.hide();
    }
  }
}

function createChampSelectWindow(): void {
  const saved = settingsStore.get().champSelectBounds;
  const primary = screen.getPrimaryDisplay();
  const width = saved?.width ?? 450;
  const height = saved?.height ?? 660;
  const x = saved?.x ?? Math.max(20, primary.workArea.width - width - 36);
  const y = saved?.y ?? Math.max(40, Math.round((primary.workArea.height - height) / 2));

  champWin = new BrowserWindow({
    x,
    y,
    width,
    height,
    minWidth: 380,
    minHeight: 520,
    icon: createTrayIcon(),
    transparent: true,
    frame: false,
    resizable: true,
    alwaysOnTop: false,
    skipTaskbar: false,
    show: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  void champWin.loadURL(rendererUrl('champselect'));

  let saveBoundsTimer: NodeJS.Timeout | null = null;
  const persistBounds = () => {
    if (!champWin || champWin.isDestroyed()) return;
    if (saveBoundsTimer) clearTimeout(saveBoundsTimer);
    saveBoundsTimer = setTimeout(() => {
      if (!champWin || champWin.isDestroyed()) return;
      settingsStore.update({ champSelectBounds: champWin.getBounds() });
    }, 300);
  };

  champWin.on('move', persistBounds);
  champWin.on('resize', persistBounds);
  champWin.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      champWin?.hide();
    }
  });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function rebuildTrayMenu(): void {
  if (!tray) return;
  const stats = dataService.getCacheStats();
  const hk = settingsStore.get().hotkeys;
  const menu = Menu.buildFromTemplate([
    {
      label: '打开 / 隐藏选人助手窗',
      click: () => {
        if (!champWin) return;
        if (champWin.isVisible()) champWin.hide();
        else {
          champWin.show();
          champWin.focus();
        }
      },
    },
    { type: 'separator' },
    {
      label: `局内攻略面板 (${hk.toggleGuide})`,
      click: () => void toggleGuideDrawer(),
    },
    { type: 'separator' },
    {
      label: `缓存占用：${formatBytes(stats.totalBytes)} (${stats.patch})`,
      enabled: false,
    },
    {
      label: '刷新排行缓存 (清理 1h/6h 排行)',
      click: () => {
        dataService.clearRankingCache();
        rebuildTrayMenu();
      },
    },
    {
      label: '彻底清空全部缓存 (含图标)',
      click: () => {
        dataService.clearAllCache();
        rebuildTrayMenu();
      },
    },
    { type: 'separator' },
    {
      label: `检查更新 (v${app.getVersion()})`,
      click: () => {
        if (champWin && !champWin.isDestroyed()) {
          champWin.show();
          champWin.focus();
        }
        void appUpdater.checkForUpdates();
      },
    },
    { type: 'separator' },
    {
      label: '退出海克斯大乱斗助手',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

function createTray(): void {
  tray = new Tray(createTrayIcon());
  tray.setToolTip('LOL 海克斯大乱斗助手');
  tray.on('double-click', () => {
    if (!champWin) return;
    champWin.show();
    champWin.focus();
  });
  rebuildTrayMenu();
}

function sortByWinRateDesc(a: ChampionSummary, b: ChampionSummary): number {
  const wa = a.cnWinRate ?? -1;
  const wb = b.cnWinRate ?? -1;
  if (wa !== wb) return wb - wa;
  return (a.opggRank ?? 999) - (b.opggRank ?? 999);
}

async function handleLcuUpdate(snapshot: LcuChampSelectSnapshot): Promise<void> {
  statusState = {
    ...statusState,
    lcuConnected: snapshot.connected,
    lcuNeedsAdmin: snapshot.needsAdmin,
  };
  broadcast('event:status', statusState);

  if (champSelectState.isDemo && !snapshot.inChampSelect) {
    // Don't overwrite active demo unless user actually enters real champ select
    return;
  }

  if (!snapshot.inChampSelect) {
    champSelectState = {
      active: false,
      isDemo: false,
      myChampionId: null,
      myChampion: null,
      cardChampions: [],
      cardsOrdered: [],
      benchChampions: [],
      benchOrdered: [],
      teammateChampionIds: [],
      selectedPreview: null,
      lcuConnected: snapshot.connected,
    };
    broadcast('event:champSelect', champSelectState);
    setChampOverlayTracking(false);

    // Loading screen detected (GameStart / InProgress before gameTime >= 2s on the bridge):
    // Fetch 10-player ARAM stats & premades and render directly inside the 10 loading-screen cards!
    if (
      (snapshot.gameflowPhase === 'GameStart' || snapshot.gameflowPhase === 'InProgress') &&
      !matchHasStarted &&
      !loadingShownForCurrentMatch
    ) {
      loadingShownForCurrentMatch = true;
      void matchHistoryService
        .fetchMatchPlayers(false)
        .then((data) => {
          // Never let an unsynced LCU-order fetch overwrite a Live-Client-synced loading overlay!
          if (!data.liveOrderSynced && loadingOverlayState.data?.liveOrderSynced) {
            return;
          }
          if (
            !matchHasStarted &&
            (data.topRowTeam.length > 0 || data.bottomRowTeam.length > 0)
          ) {
            setLoadingOverlay({ visible: true, data });
          }
        })
        .catch(() => {});
    } else if (
      snapshot.gameflowPhase !== 'GameStart' &&
      snapshot.gameflowPhase !== 'InProgress'
    ) {
      loadingShownForCurrentMatch = false;
      loadingOrderSynced = false;
      matchHasStarted = false;
      if (loadingOverlayState.visible) {
        setLoadingOverlay({ visible: false, data: null });
      }
    }
    return;
  }

  // Entered a fresh ChampSelect -> reset loading screen trigger for the upcoming match
  loadingShownForCurrentMatch = false;
  loadingOrderSynced = false;
  matchHasStarted = false;
  if (loadingOverlayState.visible) {
    setLoadingOverlay({ visible: false, data: null });
  }

  if (snapshot.debugInfo) {
    writeLog(`ChampSelect LCU: ${snapshot.debugInfo}`);
  }

  const summaries = await dataService.getChampionSummaries().catch(() => []);
  const byId = new Map(summaries.map((c) => [c.championId, c]));

  const myChampion = snapshot.myChampionId ? (byId.get(snapshot.myChampionId) ?? null) : null;
  const cardsOrdered = snapshot.cardChampionIds
    .map((id) => byId.get(id))
    .filter((c): c is NonNullable<typeof c> => Boolean(c));
  const cardChampions = [...cardsOrdered].sort(sortByWinRateDesc);
  const benchOrdered = snapshot.benchChampionIds
    .map((id) => byId.get(id))
    .filter((c): c is NonNullable<typeof c> => Boolean(c));
  const benchChampions = [...benchOrdered].sort(sortByWinRateDesc);

  const primaryPreviewId = snapshot.myChampionId ?? cardChampions[0]?.championId ?? null;
  let preview: ChampionDetailData | null = champSelectState.selectedPreview;
  if (
    primaryPreviewId &&
    (!preview || preview.champion.championId !== primaryPreviewId)
  ) {
    preview = await dataService.getChampionDetail(primaryPreviewId).catch(() => null);
  }

  champSelectState = {
    active: true,
    isDemo: false,
    myChampionId: snapshot.myChampionId,
    myChampion,
    cardChampions,
    cardsOrdered,
    benchChampions,
    benchOrdered,
    teammateChampionIds: snapshot.teammateChampionIds,
    selectedPreview: preview,
    lcuConnected: snapshot.connected,
  };

  if (snapshot.myChampionId) {
    statusState = {
      ...statusState,
      currentChampionId: snapshot.myChampionId,
      currentChampionName: myChampion?.name ?? null,
    };
    screenDetector.setChampion(snapshot.myChampionId);
  }

  broadcast('event:champSelect', champSelectState);
  broadcast('event:status', statusState);
  setChampOverlayTracking(true);
}

async function handleLiveGameUpdate(snapshot: LiveGameSnapshot): Promise<void> {
  statusState = { ...statusState, liveClientConnected: snapshot.inGame };

  if (snapshot.inGame) {
    wasInGame = true;
    // Pause LCU PowerShell discovery while in-game to guarantee 0 background CPU spikes
    lcuClient?.setPaused(true);
    setChampOverlayTracking(false);
    // Only hide the 10-card loading overlay AFTER gameTime >= 2s (loading screen truly closed & spawned!)
    if (snapshot.matchStarted) {
      matchHasStarted = true;
      if (loadingOverlayState.visible) {
        setLoadingOverlay({ visible: false, data: null });
      }
    } else if (!loadingOrderSynced) {
      // Live Client API just came online during loading screen -> re-sync card order to exact left-to-right loading slots (cached, instant!)
      loadingOrderSynced = true;
      void matchHistoryService
        .fetchMatchPlayers(false)
        .then((data) => {
          if (
            !matchHasStarted &&
            (data.topRowTeam.length > 0 || data.bottomRowTeam.length > 0)
          ) {
            setLoadingOverlay({ visible: true, data });
          }
        })
        .catch(() => {});
    }
    // Auto-hide the floating champ select window in-game so 0 overlays sit over LOL during normal gameplay
    if (champWin && !champWin.isDestroyed() && champWin.isVisible()) {
      champWin.hide();
    }
    if (snapshot.championKey) {
      const champ = await dataService.getChampionSummaryByKey(snapshot.championKey).catch(() => null);
      if (champ) {
        statusState = {
          ...statusState,
          currentChampionId: champ.championId,
          currentChampionName: champ.name,
        };
        screenDetector.setChampion(champ.championId);
        // Pre-warm champion detail cache in background
        void dataService.getChampionDetail(champ.championId).catch(() => null);
      }
    }
    screenDetector.startWatching();
  } else {
    // Match just ended -> clear per-player 30-min cache so the next match reflects the just-finished game!
    if (wasInGame) {
      wasInGame = false;
      matchHistoryService.clearCache();
      writeLog('[MatchHistory] match ended -> cleared player cache for next game');
    }
    matchHasStarted = false;
    lcuClient?.setPaused(false);
    screenDetector.stopWatching();
    if (overlayState.visible && overlayState.source !== 'demo') {
      overlayState = { ...overlayState, visible: false, cards: [] };
      broadcast('event:overlay', overlayState);
      syncOverlayInteractivity();
    }
  }

  broadcast('event:status', statusState);
}

async function toggleGuideDrawer(
  forceState?: boolean,
  preferredTab?: 'guide' | 'match',
): Promise<boolean> {
  guideOpen = forceState !== undefined ? forceState : !guideOpen;
  const champId = statusState.currentChampionId ?? champSelectState.myChampionId ?? 157;
  const detail = guideOpen ? await dataService.getChampionDetail(champId).catch(() => null) : null;
  broadcast('event:guideToggle', { open: guideOpen, detail, tab: preferredTab });
  if (guideWin && !guideWin.isDestroyed()) {
    if (guideOpen) {
      showOverlayWindow(guideWin, true);
    } else {
      hideOverlayWindow(guideWin);
    }
  }
  syncZOrderKeepAlive();
  return guideOpen;
}

async function runDemoChampSelect(): Promise<void> {
  const summaries = await dataService.getChampionSummaries().catch(() => []);
  const byId = new Map(summaries.map((c) => [c.championId, c]));
  const myId = 157; // 亚索
  const cardIds = [54, 59, 157]; // 熔岩巨兽, 德玛西亚皇子, 亚索
  const benchIds = [4, 99, 81, 222, 238]; // 卡牌, 拉克丝, 伊泽瑞尔, 金克丝, 劫
  const myChampion = byId.get(myId) ?? summaries[0] ?? null;
  const cardsOrdered = cardIds
    .map((id) => byId.get(id))
    .filter((c): c is NonNullable<typeof c> => Boolean(c));
  const cardChampions = [...cardsOrdered].sort(sortByWinRateDesc);
  const benchOrdered = benchIds
    .map((id) => byId.get(id))
    .filter((c): c is NonNullable<typeof c> => Boolean(c));
  const benchChampions = [...benchOrdered].sort(sortByWinRateDesc);

  const targetId = cardChampions[0]?.championId ?? myChampion?.championId ?? myId;
  const preview = await dataService.getChampionDetail(targetId).catch(() => null);

  champSelectState = {
    active: true,
    isDemo: true,
    myChampionId: targetId,
    myChampion,
    cardChampions,
    cardsOrdered,
    benchChampions,
    benchOrdered,
    teammateChampionIds: [],
    selectedPreview: preview,
    lcuConnected: statusState.lcuConnected,
  };

  statusState = {
    ...statusState,
    currentChampionId: targetId,
    currentChampionName: myChampion?.name ?? '亚索',
  };

  broadcast('event:champSelect', champSelectState);
  broadcast('event:status', statusState);
  if (champWin && !champWin.isDestroyed()) {
    champWin.show();
    champWin.focus();
  }
  rebuildTrayMenu();
}

async function runDemoAugmentOverlay(championId?: number): Promise<void> {
  const targetId = championId ?? statusState.currentChampionId ?? champSelectState.myChampionId ?? 157;
  const detail = await dataService.getChampionDetail(targetId).catch(() => null);
  if (!detail || detail.augments.length < 3) return;

  // Pick 3 real augments of the same rarity (prefer prismatic=8, else gold=4) spanning top/mid/low tiers
  const prismatics = detail.augments.filter((a) => a.rarity === 8);
  const pool = prismatics.length >= 3 ? prismatics : detail.augments;
  const picked = [
    pool[0],
    pool[Math.min(pool.length - 1, Math.floor(pool.length * 0.4))],
    pool[Math.min(pool.length - 1, Math.floor(pool.length * 0.85))],
  ];

  // Shuffle visual slot positions so best isn't always on the left
  const shuffled = [picked[1], picked[0], picked[2]];
  const rawSlots: RawDetectedSlot[] = shuffled.map((aug, idx) => ({
    slotIndex: idx as 0 | 1 | 2,
    augment: aug,
    matchedBy: 'demo',
    confidence: 0.99,
  }));

  const cards = evaluateAugmentTriple(detail.champion.name, rawSlots);
  overlayState = {
    visible: true,
    champion: detail.champion,
    cards,
    detectedAt: Date.now(),
    source: 'demo',
    calibration: settingsStore.get().calibration,
  };

  broadcast('event:overlay', overlayState);
  syncOverlayInteractivity();
  rebuildTrayMenu();
}

function registerIpcHandlers(): void {
  ipcMain.handle('app:getStatus', () => statusState);
  ipcMain.handle('app:getSettings', () => settingsStore.get());
  ipcMain.handle('champ:getState', () => champSelectState);
  ipcMain.handle('overlay:getState', () => overlayState);
  ipcMain.handle('overlay:getLoadingState', () => loadingOverlayState);

  ipcMain.handle('data:getSummaries', (_e, force: boolean) =>
    dataService.getChampionSummaries(force),
  );
  ipcMain.handle('data:getChampionDetail', (_e, championId: number, force: boolean) =>
    dataService.getChampionDetail(championId, force),
  );

  ipcMain.handle('champ:selectPreview', async (_e, championId: number) => {
    const detail = await dataService.getChampionDetail(championId).catch(() => null);
    champSelectState = { ...champSelectState, selectedPreview: detail };
    statusState = {
      ...statusState,
      currentChampionId: championId,
      currentChampionName: detail?.champion.name ?? statusState.currentChampionName,
    };
    screenDetector.setChampion(championId);
    broadcast('event:champSelect', champSelectState);
    broadcast('event:status', statusState);
    rebuildTrayMenu();
    return detail;
  });

  ipcMain.handle('overlay:scanNow', async () => {
    await screenDetector.scanNow();
  });

  ipcMain.handle('overlay:hide', () => {
    overlayState = { ...overlayState, visible: false, cards: [] };
    broadcast('event:overlay', overlayState);
    syncOverlayInteractivity();
  });

  ipcMain.handle('overlay:toggleGuide', (_e, open?: boolean) => toggleGuideDrawer(open));

  ipcMain.handle('settings:setAutoDetect', (_e, enabled: boolean) => {
    settingsStore.update({ autoDetectEnabled: enabled });
    if (enabled && statusState.liveClientConnected) {
      screenDetector.startWatching();
    } else if (!enabled) {
      screenDetector.stopWatching();
    }
    return enabled;
  });

  ipcMain.handle('settings:saveHotkeys', (_e, hotkeys: HotkeyConfig) => {
    settingsStore.update({ hotkeys });
    const status = registerHotkeys();
    rebuildTrayMenu();
    return { hotkeys: settingsStore.get().hotkeys, status };
  });

  ipcMain.handle('settings:getHotkeyStatus', () => hotkeyStatus);

  ipcMain.handle('window:hideChampSelect', () => {
    champWin?.hide();
  });

  ipcMain.handle('cache:getStats', () => dataService.getCacheStats());
  ipcMain.handle('cache:clearRanking', () => {
    const stats = dataService.clearRankingCache();
    rebuildTrayMenu();
    return stats;
  });
  ipcMain.handle('cache:clearAll', () => {
    const stats = dataService.clearAllCache();
    matchHistoryService?.clearCache();
    rebuildTrayMenu();
    return stats;
  });

  ipcMain.handle('match:getPlayers', (_e, force = false) =>
    matchHistoryService.fetchMatchPlayers(force),
  );

  ipcMain.handle('updater:getState', () => appUpdater.getState());
  ipcMain.handle('updater:setServerUrl', (_e, url: string) => {
    settingsStore.update({ updateServerUrl: url.trim() });
    return appUpdater.setServerUrl(url);
  });
  ipcMain.handle('updater:check', () => appUpdater.checkForUpdates());
  ipcMain.handle('updater:download', () => appUpdater.downloadUpdate());
  ipcMain.handle('updater:install', () => {
    isQuitting = true;
    appUpdater.quitAndInstall();
  });

  ipcMain.handle('demo:champSelect', () => runDemoChampSelect());
  ipcMain.handle('demo:augmentOverlay', (_e, championId?: number) =>
    runDemoAugmentOverlay(championId),
  );
  ipcMain.handle('demo:stop', () => {
    overlayState = { ...overlayState, visible: false, cards: [] };
    if (champSelectState.isDemo) {
      champSelectState = {
        ...champSelectState,
        active: false,
        isDemo: false,
        cardChampions: [],
        cardsOrdered: [],
        benchChampions: [],
        benchOrdered: [],
        selectedPreview: null,
      };
    }
    broadcast('event:overlay', overlayState);
    broadcast('event:champSelect', champSelectState);
    syncOverlayInteractivity();
  });
}

function safeRegister(accelerator: string, cb: () => void): boolean {
  if (!accelerator || !accelerator.trim()) return false;
  try {
    return globalShortcut.register(accelerator.trim(), cb);
  } catch {
    return false;
  }
}

function dispatchHotkeyAction(action: HotkeyAction, via: 'global' | 'native'): void {
  const now = Date.now();
  // Deduplicate when both globalShortcut and GetAsyncKeyState fire on Desktop
  if (now - lastHotkeyAt[action] < 320) return;
  lastHotkeyAt[action] = now;

  const { hotkeys } = settingsStore.get();
  if (action === 'toggleGuide') {
    writeLog(`Hotkey triggered [${via}]: toggleGuide (${hotkeys.toggleGuide})`);
    void toggleGuideDrawer();
  }
}

function registerHotkeys(): HotkeyRegistrationStatus {
  globalShortcut.unregisterAll();
  const { hotkeys } = settingsStore.get();
  const okGuide = safeRegister(hotkeys.toggleGuide, () =>
    dispatchHotkeyAction('toggleGuide', 'global'),
  );

  // Also run Win32 GetAsyncKeyState watcher so hotkeys ALWAYS work inside League of Legends
  nativeHotkeyWatcher?.start(hotkeys);

  hotkeyStatus = {
    toggleGuide: okGuide || Boolean(hotkeys.toggleGuide),
  };
  writeLog(`Hotkeys registered: toggleGuide(${hotkeys.toggleGuide})=${okGuide}`);
  return hotkeyStatus;
}

async function bootstrap(): Promise<void> {
  const userDataDir = app.getPath('userData');
  logFilePath = path.join(userDataDir, 'app.log');
  const isAdmin = checkIsAdmin();
  statusState = { ...statusState, isAdmin };
  writeLog(`=== Bootstrap started | isAdmin=${isAdmin} | pid=${process.pid} ===`);
  settingsStore = new SettingsStore(userDataDir);
  dataService = new DataService(userDataDir);
  iconMatcher = new IconMatcher(dataService.cache);

  overlayState = {
    visible: false,
    champion: null,
    cards: [],
    detectedAt: 0,
    source: 'auto',
    calibration: settingsStore.get().calibration,
  };

  screenDetector = new ScreenDetector({
    dataService,
    iconMatcher,
    getCalibration: () => settingsStore.get().calibration,
    onLog: (msg) => writeLog(msg),
    onOverlayUpdate: (next) => {
      overlayState = next;
      broadcast('event:overlay', overlayState);
      syncOverlayInteractivity();
    },
    onStateChange: (detectorState) => {
      statusState = { ...statusState, detectorState };
      broadcast('event:status', statusState);
    },
  });

  nativeHotkeyWatcher = new NativeHotkeyWatcher(
    (action) => dispatchHotkeyAction(action, 'native'),
    (msg) => writeLog(msg),
  );

  appUpdater = new AppUpdater({
    updateServerUrl: settingsStore.get().updateServerUrl,
    onStateChange: (uState) => broadcast('event:updateState', uState),
    onLog: (msg) => writeLog(msg),
  });

  registerIpcHandlers();
  createOverlayWindow();
  createGuideWindow();
  createChampOverlayWindow();
  createChampSelectWindow();
  createTray();
  registerHotkeys();
  // Pre-warm single persistent Windows OCR worker so in-game scans take ~80ms with 0 process-spawn stutter
  warmupWinOcr();

  // Extract & cache the real local LOL icon + H corner badge, then refresh Tray & Window icon
  void ensureLolHAppIcon(dataService.cache).then((icon) => {
    if (tray && !tray.isDestroyed()) tray.setImage(icon);
    if (champWin && !champWin.isDestroyed()) champWin.setIcon(icon);
  });

  // Background warm-up of patch + static metadata (uses disk cache if unchanged)
  void (async () => {
    const patch = await dataService.ensurePatch().catch(() => '');
    statusState = { ...statusState, patch };
    broadcast('event:status', statusState);
    const augMeta = await dataService.getAugmentMeta().catch(() => []);
    if (augMeta.length > 0) {
      void iconMatcher.ensureLoaded(augMeta).then(() => rebuildTrayMenu());
    }
    void dataService.getChampionSummaries().then(() => rebuildTrayMenu());
  })();

  // Auto-check for updates silently 5 seconds after startup (packaged .exe only)
  if (app.isPackaged) {
    setTimeout(() => void appUpdater.checkForUpdates(), 5000);
  }

  lcuClient = new LcuClient((snap) => void handleLcuUpdate(snap));
  matchHistoryService = new MatchHistoryService(lcuClient, dataService, (msg) => writeLog(msg));
  liveClient = new LiveClient((snap) => void handleLiveGameUpdate(snap));
  lcuClient.start();
  liveClient.start();
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (champWin) {
      champWin.show();
      champWin.focus();
    }
  });

  void app.whenReady().then(bootstrap);

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    setChampOverlayTracking(false);
    nativeHotkeyWatcher?.stop();
    stopWinOcr();
    lcuClient?.stop();
    liveClient?.stop();
    screenDetector?.stopWatching();
  });
}
