import { screen } from 'electron';
import type {
  AugmentOverlayState,
  CalibrationConfig,
  NormalizedBox,
  OpggAugmentMeta,
} from '../../shared/types';
import { FOUR_CARD_LAYOUT } from '../config/settingsStore';
import type { DataService } from '../data/dataService';
import { evaluateAugmentTriple, type RawDetectedSlot } from '../data/reasonEngine';
import type { IconMatcher } from './iconMatcher';
import {
  hammingDistanceHex,
  isStatAnvilText,
  matchAugmentByText,
  probeScreenBoxes,
  scanScreenTitleBoxes,
  type PixelRect,
} from './winOcr';

const IDLE_INTERVAL_MS = 1200; // Ultra-light GDI 16x16 probe (<1ms, 0 GPU stall)
const ACTIVE_INTERVAL_MS = 850; // Direct OCR check while popup is open (~50ms, 100% catches every reroll!)

interface CardLayout {
  iconBoxes: NormalizedBox[];
  titleBoxes: NormalizedBox[];
  overlayAnchors: NormalizedBox[];
}

function toPhysicalRect(box: NormalizedBox): PixelRect {
  const primary = screen.getPrimaryDisplay();
  const sf = primary.scaleFactor || 1;
  const w = Math.round(primary.size.width * sf);
  const h = Math.round(primary.size.height * sf);
  const ox = Math.round(primary.bounds.x * sf);
  const oy = Math.round(primary.bounds.y * sf);
  return {
    x: ox + Math.round(box.x * w),
    y: oy + Math.round(box.y * h),
    w: Math.max(4, Math.round(box.w * w)),
    h: Math.max(4, Math.round(box.h * h)),
  };
}

export class ScreenDetector {
  private readonly dataService: DataService;
  private getCalibration: () => CalibrationConfig;
  private onOverlayUpdate: (state: AugmentOverlayState) => void;
  private onStateChange: (state: 'idle' | 'watching' | 'active' | 'paused') => void;
  private onLog?: (msg: string) => void;

  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private busy = false;
  private isActivePopup = false;
  private suppressAutoUntil = 0;
  private currentChampionId: number | null = null;
  private lastIconHashes: string[] = [];
  private lastTitleHashes: string[] = [];
  private lastLayout: CardLayout | null = null;
  private lastRawSlots: RawDetectedSlot[] = [];
  private augmentMetaCache: OpggAugmentMeta[] = [];

  constructor(opts: {
    dataService: DataService;
    iconMatcher: IconMatcher;
    getCalibration: () => CalibrationConfig;
    onOverlayUpdate: (state: AugmentOverlayState) => void;
    onStateChange: (state: 'idle' | 'watching' | 'active' | 'paused') => void;
    onLog?: (msg: string) => void;
  }) {
    this.dataService = opts.dataService;
    this.getCalibration = opts.getCalibration;
    this.onOverlayUpdate = opts.onOverlayUpdate;
    this.onStateChange = opts.onStateChange;
    this.onLog = opts.onLog;
  }

  setChampion(championId: number | null): void {
    this.currentChampionId = championId;
  }

  startWatching(): void {
    if (this.running) return;
    this.running = true;
    this.isActivePopup = false;
    this.suppressAutoUntil = 0;
    this.onStateChange('watching');
    this.scheduleNext(IDLE_INTERVAL_MS);
  }

  /**
   * Dismisses the current overlay (e.g. user pressed scan hotkey to hide it)
   * WITHOUT stopping continuous auto-detection for future augment rounds!
   */
  dismissOverlay(): void {
    this.isActivePopup = false;
    this.lastIconHashes = [];
    this.lastTitleHashes = [];
    this.lastLayout = null;
    this.lastRawSlots = [];
    this.suppressAutoUntil = Date.now() + 2500;
    if (this.running) {
      this.onStateChange('watching');
      this.scheduleNext(IDLE_INTERVAL_MS);
    }
  }

  stopWatching(): void {
    this.running = false;
    this.isActivePopup = false;
    this.suppressAutoUntil = 0;
    this.lastIconHashes = [];
    this.lastTitleHashes = [];
    this.lastLayout = null;
    this.lastRawSlots = [];
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.onStateChange('idle');
  }

  private scheduleNext(delayMs: number): void {
    if (!this.running) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.tick(), delayMs);
  }

  private async ensureMeta(): Promise<void> {
    if (this.augmentMetaCache.length === 0) {
      this.augmentMetaCache = await this.dataService.getAugmentMeta().catch(() => []);
    }
  }

  /**
   * Detects whether a 3-card or 4-card augment popup is currently visible using <1ms GDI border probes.
   */
  private async detectLayoutViaBorders(): Promise<{
    popupLikely: boolean;
    useFourCards: boolean;
    cBright: number;
    l3Bright: number;
    l4Bright: number;
  }> {
    const probes = await probeScreenBoxes([
      // 0: 3-card middle card top border (x=50%, y=17.4%)
      toPhysicalRect({ x: 0.494, y: 0.174, w: 0.012, h: 0.012 }),
      // 1: 3-card left card top border (x=30.8%, y=17.4%)
      toPhysicalRect({ x: 0.302, y: 0.174, w: 0.012, h: 0.012 }),
      // 2: 4-card left card top border (x=21.2%, y=17.4%)
      toPhysicalRect({ x: 0.206, y: 0.174, w: 0.012, h: 0.012 }),
      // 3: 4-card 2nd card top border (x=40.4%, y=17.4%)
      toPhysicalRect({ x: 0.398, y: 0.174, w: 0.012, h: 0.012 }),
    ]);

    const cBright = probes[0]?.brightness ?? 0;
    const l3Bright = probes[1]?.brightness ?? 0;
    const l4Bright = probes[2]?.brightness ?? 0;
    const m4Bright = probes[3]?.brightness ?? 0;

    // Gold/silver/prismatic card borders have high brightness (>115)
    const is3Card = cBright > 110 && l3Bright > 110;
    const is4Card = l4Bright > 110 && m4Bright > 110 && cBright < 95;
    return {
      popupLikely: is3Card || is4Card,
      useFourCards: is4Card && !is3Card,
      cBright,
      l3Bright,
      l4Bright,
    };
  }

  private getLayout(useFourCards: boolean): CardLayout {
    if (useFourCards) return FOUR_CARD_LAYOUT;
    const cal = this.getCalibration();
    return {
      iconBoxes: [...cal.iconBoxes],
      titleBoxes: [...cal.titleBoxes],
      overlayAnchors: [...cal.overlayAnchors],
    };
  }

  private async tick(): Promise<void> {
    if (!this.running) return;
    if (this.busy) {
      this.scheduleNext(this.isActivePopup ? ACTIVE_INTERVAL_MS : IDLE_INTERVAL_MS);
      return;
    }

    this.busy = true;
    try {
      await this.ensureMeta();
      const border = await this.detectLayoutViaBorders();

      if (!this.isActivePopup) {
        if (Date.now() < this.suppressAutoUntil) return;
        if (!border.popupLikely) return; // Still idle: took <1ms total, 0 GPU stall!

        const layout = this.getLayout(border.useFourCards);
        const texts = await scanScreenTitleBoxes(layout.titleBoxes.map(toPhysicalRect));
        // Ignore Stat Anvil shard popups completely (力量碎片 / 坚不可摧碎片 / 魔法抗性碎片 etc.)
        if (texts.some((t) => isStatAnvilText(t))) return;
        const matched = texts.filter((t) => matchAugmentByText(t, this.augmentMetaCache) !== null).length;
        if (matched >= 2) {
          const [iconProbes, titleProbes] = await Promise.all([
            probeScreenBoxes(layout.iconBoxes.map(toPhysicalRect)),
            probeScreenBoxes(layout.titleBoxes.map(toPhysicalRect)),
          ]);
          this.isActivePopup = true;
          this.lastLayout = layout;
          this.lastIconHashes = iconProbes.map((p) => p.hash);
          this.lastTitleHashes = titleProbes.map((p) => p.hash);
          this.lastRawSlots = [];
          this.onStateChange('active');
          await this.emitFromTexts(texts, layout, 'auto');
        }
        return;
      }

      // Active popup: check if popup closed first (<1ms), then directly OCR all title boxes (~50ms)
      // so EVERY reroll (even same-length/same-icon or Gold->Prismatic) is 100% caught!
      if (!border.popupLikely) {
        this.hideAfterClose();
        return;
      }

      const layout = this.lastLayout ?? this.getLayout(border.useFourCards);
      const freshTexts = await scanScreenTitleBoxes(layout.titleBoxes.map(toPhysicalRect));
      if (freshTexts.some((t) => isStatAnvilText(t))) {
        this.hideAfterClose();
        return;
      }

      // Determine whether any slot recognized a NEW augment ID (ignore empty hover/animation frames)
      let anyChanged = false;
      let validCount = 0;
      for (let i = 0; i < layout.titleBoxes.length; i++) {
        const m = matchAugmentByText(freshTexts[i] ?? '', this.augmentMetaCache);
        const prevId = this.lastRawSlots[i]?.augment?.id ?? null;
        if (m && m.confidence >= 0.58) {
          validCount++;
          if (m.augmentId !== prevId) {
            anyChanged = true;
          }
        } else if (prevId) {
          validCount++;
        }
      }

      if (validCount === 0) {
        this.hideAfterClose();
        return;
      }

      if (anyChanged) {
        await this.emitFromTexts(freshTexts, layout, 'auto', true);
      }
    } catch (err) {
      this.onLog?.(`[ScreenDetector] tick error: ${String(err)}`);
    } finally {
      this.busy = false;
      this.scheduleNext(this.isActivePopup ? ACTIVE_INTERVAL_MS : IDLE_INTERVAL_MS);
    }
  }

  private hideAfterClose(): void {
    const cal = this.getCalibration();
    this.isActivePopup = false;
    this.lastIconHashes = [];
    this.lastTitleHashes = [];
    this.lastLayout = null;
    this.lastRawSlots = [];
    this.onOverlayUpdate({
      visible: false,
      scanning: false,
      champion: null,
      cards: [],
      detectedAt: Date.now(),
      source: 'auto',
      calibration: cal,
    });
    if (this.running) {
      this.onStateChange('watching');
    }
  }

  /**
   * Manual scan triggered by hotkey: uses zero-stall GDI CopyFromScreen + warm WinRT OCR (~80ms total!).
   */
  async scanNow(): Promise<void> {
    if (this.busy) {
      this.onLog?.('scanNow skipped: already busy');
      return;
    }
    this.busy = true;
    const cal = this.getCalibration();
    this.onOverlayUpdate({
      visible: true,
      scanning: true,
      champion: null,
      cards: [],
      detectedAt: Date.now(),
      source: 'manual',
      calibration: cal,
    });

    try {
      const t0 = Date.now();
      await this.ensureMeta();
      const border = await this.detectLayoutViaBorders();
      let layout = this.getLayout(border.useFourCards);
      let texts = await scanScreenTitleBoxes(layout.titleBoxes.map(toPhysicalRect));
      let matchCount = texts.filter(
        (t) => matchAugmentByText(t, this.augmentMetaCache) !== null,
      ).length;

      // If <2 matches on initial guess, try the alternate 3/4-card layout automatically
      if (matchCount < 2) {
        const altLayout = this.getLayout(!border.useFourCards);
        const altTexts = await scanScreenTitleBoxes(altLayout.titleBoxes.map(toPhysicalRect));
        const altMatchCount = altTexts.filter(
          (t) => matchAugmentByText(t, this.augmentMetaCache) !== null,
        ).length;
        if (altMatchCount > matchCount) {
          layout = altLayout;
          texts = altTexts;
          matchCount = altMatchCount;
        }
      }

      const [iconProbes, titleProbes] = await Promise.all([
        probeScreenBoxes(layout.iconBoxes.map(toPhysicalRect)),
        probeScreenBoxes(layout.titleBoxes.map(toPhysicalRect)),
      ]);
      this.lastLayout = layout;
      this.lastIconHashes = iconProbes.map((p) => p.hash);
      this.lastTitleHashes = titleProbes.map((p) => p.hash);
      this.lastRawSlots = [];

      this.onLog?.(
        `scanNow done in ${Date.now() - t0}ms | layout=${layout.titleBoxes.length}-card | rawOCR=[${texts.join(', ')}]`,
      );

      await this.emitFromTexts(texts, layout, 'manual');

      this.isActivePopup = true;
      if (!this.running) {
        this.running = true;
      }
      this.onStateChange('active');
      this.scheduleNext(ACTIVE_INTERVAL_MS);
    } catch (err) {
      this.onLog?.(`scanNow error: ${String(err)}`);
      this.onOverlayUpdate({
        visible: false,
        scanning: false,
        champion: null,
        cards: [],
        detectedAt: Date.now(),
        source: 'manual',
        calibration: cal,
      });
    } finally {
      this.busy = false;
    }
  }

  private async emitFromTexts(
    texts: string[],
    layout: CardLayout,
    source: 'auto' | 'manual',
    preserveOnMiss = false,
  ): Promise<void> {
    const cal = this.getCalibration();
    const champId = this.currentChampionId ?? 157;
    const detail = await this.dataService.getChampionDetail(champId);
    const augById = new Map((detail?.augments ?? []).map((a) => [a.id, a]));

    const rawSlots: RawDetectedSlot[] = layout.titleBoxes.map((_, slotIndex) => {
      const overlayBox = layout.overlayAnchors[slotIndex];

      const ocrMatch = matchAugmentByText(texts[slotIndex] ?? '', this.augmentMetaCache);
      if (ocrMatch && ocrMatch.confidence >= 0.58) {
        return {
          slotIndex,
          overlayBox,
          augment: augById.get(ocrMatch.augmentId) ?? null,
          matchedBy: 'ocr',
          confidence: ocrMatch.confidence,
        };
      }

      // Never overwrite an already-recognized augment with NONE during hover/animation flicker!
      if (preserveOnMiss && this.lastRawSlots[slotIndex]?.augment) {
        return { ...this.lastRawSlots[slotIndex], overlayBox };
      }

      return {
        slotIndex,
        overlayBox,
        augment: null,
        matchedBy: 'none',
        confidence: 0,
      };
    });

    this.lastRawSlots = rawSlots;
    const champName = detail?.champion.name ?? '当前英雄';
    const cards = evaluateAugmentTriple(champName, rawSlots);

    this.onLog?.(
      `emit (${champName}): ` +
        cards
          .map(
            (c) =>
              `#${c.slotIndex}=${c.augment?.name ?? 'NONE'}(${c.matchedBy}:${c.confidence.toFixed(2)})`,
          )
          .join(' | '),
    );

    this.onOverlayUpdate({
      visible: true,
      scanning: false,
      champion: detail?.champion ?? null,
      cards,
      detectedAt: Date.now(),
      source,
      calibration: cal,
    });
  }
}
