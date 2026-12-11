import fs from 'node:fs';
import path from 'node:path';
import type { CacheStats } from '../../shared/types';

export type CacheBucket = 'static' | 'ranking' | 'icons';

interface CacheEnvelope<T> {
  updatedAt: number;
  patch?: string;
  data: T;
}

export class DiskCache {
  private readonly rootDir: string;
  private readonly memory = new Map<string, CacheEnvelope<unknown>>();
  private currentPatch = '';

  constructor(baseDir: string) {
    this.rootDir = path.join(baseDir, 'cache');
    for (const bucket of ['static', 'ranking', 'icons'] as CacheBucket[]) {
      fs.mkdirSync(path.join(this.rootDir, bucket), { recursive: true });
    }
  }

  getCacheDir(): string {
    return this.rootDir;
  }

  setCurrentPatch(patch: string): void {
    if (!patch) return;
    const prev = this.readRaw<{ patch: string }>('static', '_meta_patch');
    this.currentPatch = patch;
    if (prev && prev.data.patch && prev.data.patch !== patch) {
      // Version changed: prune old static & ranking caches automatically
      this.clearBucket('static');
      this.clearBucket('ranking');
    }
    this.write('static', '_meta_patch', { patch }, patch);
  }

  getCurrentPatch(): string {
    if (this.currentPatch) return this.currentPatch;
    const meta = this.readRaw<{ patch: string }>('static', '_meta_patch');
    return meta?.data.patch ?? '';
  }

  private filePath(bucket: CacheBucket, key: string, ext = '.json'): string {
    const safeKey = key.replace(/[^a-zA-Z0-9._-]/g, '_');
    return path.join(this.rootDir, bucket, `${safeKey}${ext}`);
  }

  private memKey(bucket: CacheBucket, key: string): string {
    return `${bucket}:${key}`;
  }

  readRaw<T>(bucket: CacheBucket, key: string): CacheEnvelope<T> | null {
    const mk = this.memKey(bucket, key);
    const inMem = this.memory.get(mk) as CacheEnvelope<T> | undefined;
    if (inMem) return inMem;

    const fp = this.filePath(bucket, key);
    if (!fs.existsSync(fp)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(fp, 'utf-8')) as CacheEnvelope<T>;
      if (parsed && typeof parsed.updatedAt === 'number') {
        this.memory.set(mk, parsed);
        return parsed;
      }
    } catch {
      // Corrupt file, ignore
    }
    return null;
  }

  write<T>(bucket: CacheBucket, key: string, data: T, patch?: string): CacheEnvelope<T> {
    const env: CacheEnvelope<T> = {
      updatedAt: Date.now(),
      patch: patch ?? (this.currentPatch || undefined),
      data,
    };
    const mk = this.memKey(bucket, key);
    this.memory.set(mk, env);
    const fp = this.filePath(bucket, key);
    try {
      fs.mkdirSync(path.dirname(fp), { recursive: true });
      fs.writeFileSync(fp, JSON.stringify(env), 'utf-8');
    } catch (err) {
      console.error(`[DiskCache] Failed to write ${fp}:`, err);
    }
    return env;
  }

  readBinary(key: string, ext = '.png'): Buffer | null {
    const fp = this.filePath('icons', key, ext);
    if (!fs.existsSync(fp)) return null;
    try {
      return fs.readFileSync(fp);
    } catch {
      return null;
    }
  }

  writeBinary(key: string, buf: Buffer, ext = '.png'): void {
    const fp = this.filePath('icons', key, ext);
    try {
      fs.mkdirSync(path.dirname(fp), { recursive: true });
      fs.writeFileSync(fp, buf);
    } catch (err) {
      console.error(`[DiskCache] Failed to write binary ${fp}:`, err);
    }
  }

  /**
   * Stale-While-Revalidate helper:
   * - If fresh (within ttlMs, or matching patch when patchScoped), returns cached immediately.
   * - If stale and allowSwr=true, returns stale data immediately and triggers background refresh.
   * - If missing or force=true, awaits fetcher; falls back to stale cache on network error.
   */
  async getOrFetch<T>(opts: {
    bucket: CacheBucket;
    key: string;
    ttlMs?: number;
    patchScoped?: boolean;
    force?: boolean;
    allowSwr?: boolean;
    fetcher: () => Promise<T>;
  }): Promise<{ data: T; updatedAt: number; fromCache: boolean }> {
    const { bucket, key, ttlMs, patchScoped, force, allowSwr = true, fetcher } = opts;
    const cached = this.readRaw<T>(bucket, key);

    const isFresh =
      !force &&
      cached !== null &&
      (patchScoped
        ? Boolean(this.currentPatch && cached.patch === this.currentPatch)
        : ttlMs !== undefined
          ? Date.now() - cached.updatedAt < ttlMs
          : true);

    if (isFresh && cached) {
      return { data: cached.data, updatedAt: cached.updatedAt, fromCache: true };
    }

    if (!force && allowSwr && cached) {
      // Return stale immediately, revalidate silently in background
      void fetcher()
        .then((fresh) => this.write(bucket, key, fresh))
        .catch(() => {
          /* keep stale cache */
        });
      return { data: cached.data, updatedAt: cached.updatedAt, fromCache: true };
    }

    try {
      const fresh = await fetcher();
      const env = this.write(bucket, key, fresh);
      return { data: env.data, updatedAt: env.updatedAt, fromCache: false };
    } catch (err) {
      if (cached) {
        return { data: cached.data, updatedAt: cached.updatedAt, fromCache: true };
      }
      throw err;
    }
  }

  clearBucket(bucket: CacheBucket): void {
    for (const k of Array.from(this.memory.keys())) {
      if (k.startsWith(`${bucket}:`)) {
        this.memory.delete(k);
      }
    }
    const dir = path.join(this.rootDir, bucket);
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir)) {
      try {
        fs.rmSync(path.join(dir, entry), { recursive: true, force: true });
      } catch {
        // ignore locked file
      }
    }
  }

  clearAll(): void {
    this.memory.clear();
    this.clearBucket('static');
    this.clearBucket('ranking');
    this.clearBucket('icons');
  }

  private dirSize(dir: string): { bytes: number; count: number } {
    if (!fs.existsSync(dir)) return { bytes: 0, count: 0 };
    let bytes = 0;
    let count = 0;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const sub = this.dirSize(full);
        bytes += sub.bytes;
        count += sub.count;
      } else {
        try {
          bytes += fs.statSync(full).size;
          count += 1;
        } catch {
          // ignore
        }
      }
    }
    return { bytes, count };
  }

  getStats(): CacheStats {
    const s = this.dirSize(path.join(this.rootDir, 'static'));
    const r = this.dirSize(path.join(this.rootDir, 'ranking'));
    const i = this.dirSize(path.join(this.rootDir, 'icons'));
    return {
      totalBytes: s.bytes + r.bytes + i.bytes,
      staticBytes: s.bytes,
      rankingBytes: r.bytes,
      iconBytes: i.bytes,
      fileCount: s.count + r.count + i.count,
      patch: this.getCurrentPatch() || '未知',
      cacheDir: this.rootDir,
    };
  }
}
