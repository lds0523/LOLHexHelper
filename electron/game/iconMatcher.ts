import { nativeImage, type NativeImage } from 'electron';
import type { OpggAugmentMeta } from '../../shared/types';
import type { DiskCache } from '../cache/diskCache';

const GRID = 16; // 16x16x3 = 768 dims -> ~3KB in JSON, <2ms matching across 277 augments

interface IconFeatureEntry {
  id: number;
  name: string;
  vec: number[]; // zero-mean unit-normalized RGB values (quantized to 2 decimals in disk cache)
}

export interface IconMatchResult {
  augmentId: number;
  name: string;
  confidence: number; // cosine similarity in [-1, 1]
}

export function extractNormalizedFeature(img: NativeImage): Float32Array | null {
  if (img.isEmpty()) return null;
  const resized = img.resize({ width: GRID, height: GRID, quality: 'good' });
  const bitmap = resized.toBitmap(); // BGRA on Windows
  const totalPixels = GRID * GRID;
  if (bitmap.length < totalPixels * 4) return null;

  const vec = new Float32Array(totalPixels * 3);
  let sum = 0;
  for (let i = 0; i < totalPixels; i++) {
    const b = bitmap[i * 4];
    const g = bitmap[i * 4 + 1];
    const r = bitmap[i * 4 + 2];
    const base = i * 3;
    vec[base] = r;
    vec[base + 1] = g;
    vec[base + 2] = b;
    sum += r + g + b;
  }

  const mean = sum / vec.length;
  let normSq = 0;
  for (let i = 0; i < vec.length; i++) {
    const v = vec[i] - mean;
    vec[i] = v;
    normSq += v * v;
  }

  const norm = Math.sqrt(normSq);
  if (norm < 1e-3) return null; // Flat / solid black screen
  for (let i = 0; i < vec.length; i++) {
    vec[i] /= norm;
  }
  return vec;
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
  }
  return dot;
}

export class IconMatcher {
  private readonly cache: DiskCache;
  private entries: Array<{ id: number; name: string; vec: Float32Array }> = [];
  private warmingPromise: Promise<void> | null = null;

  constructor(cache: DiskCache) {
    this.cache = cache;
  }

  isReady(): boolean {
    return this.entries.length > 0;
  }

  async ensureLoaded(augments: OpggAugmentMeta[]): Promise<void> {
    if (this.entries.length > 0) return;
    if (this.warmingPromise) return this.warmingPromise;

    this.warmingPromise = this.loadOrBuild(augments).finally(() => {
      this.warmingPromise = null;
    });
    return this.warmingPromise;
  }

  private async loadOrBuild(augments: OpggAugmentMeta[]): Promise<void> {
    const cached = this.cache.readRaw<IconFeatureEntry[]>('static', 'augment_icon_features');
    const currentPatch = this.cache.getCurrentPatch();
    if (
      cached &&
      cached.data.length >= Math.min(augments.length * 0.7, 100) &&
      (!currentPatch || cached.patch === currentPatch)
    ) {
      this.entries = cached.data.map((e) => ({
        id: e.id,
        name: e.name,
        vec: new Float32Array(e.vec),
      }));
      return;
    }

    // Download & extract features with bounded concurrency
    const results: IconFeatureEntry[] = [];
    const queue = [...augments];
    const concurrency = 8;

    const worker = async () => {
      while (queue.length > 0) {
        const aug = queue.shift();
        if (!aug) break;
        const url = aug.smallIcon || aug.largeIcon;
        if (!url) continue;
        try {
          let buf = this.cache.readBinary(`aug_${aug.id}`, '.png');
          if (!buf) {
            const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
            if (!res.ok) continue;
            buf = Buffer.from(await res.arrayBuffer());
            this.cache.writeBinary(`aug_${aug.id}`, buf, '.png');
          }
          const img = nativeImage.createFromBuffer(buf);
          const vec = extractNormalizedFeature(img);
          if (!vec) continue;
          // Quantize to 3 decimal places to keep disk JSON compact (~0.4 MB)
          const compact = Array.from(vec, (n) => Math.round(n * 1000) / 1000);
          results.push({ id: aug.id, name: aug.name, vec: compact });
        } catch {
          // skip failed icon
        }
      }
    };

    await Promise.all(Array.from({ length: concurrency }, () => worker()));

    if (results.length > 0) {
      this.cache.write('static', 'augment_icon_features', results);
      this.entries = results.map((e) => ({
        id: e.id,
        name: e.name,
        vec: new Float32Array(e.vec),
      }));
    }
  }

  matchImage(crop: NativeImage): IconMatchResult | null {
    if (this.entries.length === 0) return null;
    const vec = extractNormalizedFeature(crop);
    if (!vec) return null;

    let best: { id: number; name: string; score: number } | null = null;
    for (const entry of this.entries) {
      const score = cosineSimilarity(vec, entry.vec);
      if (!best || score > best.score) {
        best = { id: entry.id, name: entry.name, score };
      }
    }

    if (!best) return null;
    return {
      augmentId: best.id,
      name: best.name,
      confidence: best.score,
    };
  }
}
