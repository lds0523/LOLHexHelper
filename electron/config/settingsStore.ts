import fs from 'node:fs';
import path from 'node:path';
import type { AppSettings, CalibrationConfig, HotkeyConfig, NormalizedBox } from '../../shared/types';

/**
 * Pixel-calibrated 16:9 (1920x1080) coordinates for standard 3-card ARAM Mayhem layout.
 * Card pitch is 19.2% (centers at 30.8% / 50.0% / 69.2%).
 */
export const DEFAULT_CALIBRATION: CalibrationConfig = {
  iconBoxes: [
    { x: 0.264, y: 0.207, w: 0.088, h: 0.156 },
    { x: 0.456, y: 0.207, w: 0.088, h: 0.156 },
    { x: 0.648, y: 0.207, w: 0.088, h: 0.156 },
  ],
  titleBoxes: [
    { x: 0.243, y: 0.388, w: 0.13, h: 0.048 },
    { x: 0.435, y: 0.388, w: 0.13, h: 0.048 },
    { x: 0.627, y: 0.388, w: 0.13, h: 0.048 },
  ],
  overlayAnchors: [
    { x: 0.221, y: 0.048, w: 0.174, h: 0.118 },
    { x: 0.413, y: 0.048, w: 0.174, h: 0.118 },
    { x: 0.605, y: 0.048, w: 0.174, h: 0.118 },
  ],
};

/**
 * Pixel-calibrated 16:9 coordinates for special 4-card ARAM Mayhem rounds
 * (centers at 21.2% / 40.4% / 59.6% / 78.8%, verified against real in-game screenshot).
 */
export const FOUR_CARD_LAYOUT: {
  iconBoxes: NormalizedBox[];
  titleBoxes: NormalizedBox[];
  overlayAnchors: NormalizedBox[];
} = {
  iconBoxes: [
    { x: 0.168, y: 0.207, w: 0.088, h: 0.156 },
    { x: 0.36, y: 0.207, w: 0.088, h: 0.156 },
    { x: 0.552, y: 0.207, w: 0.088, h: 0.156 },
    { x: 0.744, y: 0.207, w: 0.088, h: 0.156 },
  ],
  titleBoxes: [
    { x: 0.147, y: 0.388, w: 0.13, h: 0.048 },
    { x: 0.339, y: 0.388, w: 0.13, h: 0.048 },
    { x: 0.531, y: 0.388, w: 0.13, h: 0.048 },
    { x: 0.723, y: 0.388, w: 0.13, h: 0.048 },
  ],
  overlayAnchors: [
    { x: 0.125, y: 0.048, w: 0.174, h: 0.118 },
    { x: 0.317, y: 0.048, w: 0.174, h: 0.118 },
    { x: 0.509, y: 0.048, w: 0.174, h: 0.118 },
    { x: 0.701, y: 0.048, w: 0.174, h: 0.118 },
  ],
};

const CURRENT_SETTINGS_VERSION = 6;

const DEFAULT_SETTINGS: AppSettings = {
  settingsVersion: CURRENT_SETTINGS_VERSION,
  champSelectBounds: null,
  calibration: DEFAULT_CALIBRATION,
  autoDetectEnabled: true,
  hotkeys: {
    scanNow: 'F8',
    toggleGuide: 'F9',
  },
  updateServerUrl: '',
};

export class SettingsStore {
  private readonly filePath: string;
  private state: AppSettings;

  constructor(userDataDir: string) {
    this.filePath = path.join(userDataDir, 'settings.json');
    this.state = this.load();
  }

  private load(): AppSettings {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as Partial<AppSettings>;
        // Migrate old F2/F3 defaults that conflict with LOL ally camera keys
        const loadedHotkeys: HotkeyConfig = {
          scanNow: raw.hotkeys?.scanNow || DEFAULT_SETTINGS.hotkeys.scanNow,
          toggleGuide: raw.hotkeys?.toggleGuide || DEFAULT_SETTINGS.hotkeys.toggleGuide,
        };
        if (loadedHotkeys.scanNow === 'F2' && loadedHotkeys.toggleGuide === 'F3') {
          loadedHotkeys.scanNow = 'F8';
          loadedHotkeys.toggleGuide = 'F9';
        }
        const prevVer = raw.settingsVersion ?? 1;
        const migrated: AppSettings = {
          ...DEFAULT_SETTINGS,
          ...raw,
          settingsVersion: CURRENT_SETTINGS_VERSION,
          // Default autoDetectEnabled to true now that zero-stall GDI micro-probing is used
          autoDetectEnabled: prevVer < 6 ? true : Boolean(raw.autoDetectEnabled),
          // Upgrade to v5 snugly-anchored overlay boxes right above the augment cards
          calibration: prevVer < 5 ? structuredClone(DEFAULT_CALIBRATION) : (raw.calibration ?? DEFAULT_CALIBRATION),
          // Fill default update server URL if empty
          updateServerUrl: raw.updateServerUrl || DEFAULT_SETTINGS.updateServerUrl,
          hotkeys: loadedHotkeys,
        };
        return migrated;
      }
    } catch {
      // ignore corrupt settings
    }
    return structuredClone(DEFAULT_SETTINGS);
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.state, null, 2), 'utf-8');
    } catch (err) {
      console.error('[SettingsStore] save error:', err);
    }
  }

  get(): AppSettings {
    return this.state;
  }

  update(partial: Partial<AppSettings>): AppSettings {
    this.state = {
      ...this.state,
      ...partial,
      calibration: partial.calibration ?? this.state.calibration,
      hotkeys: partial.hotkeys ? { ...this.state.hotkeys, ...partial.hotkeys } : this.state.hotkeys,
    };
    this.save();
    return this.state;
  }

  resetCalibration(): CalibrationConfig {
    this.state.calibration = structuredClone(DEFAULT_CALIBRATION);
    this.save();
    return this.state.calibration;
  }
}
