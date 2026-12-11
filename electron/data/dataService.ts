import type {
  AugmentView,
  CacheStats,
  ChampionDetailData,
  ChampionMeta,
  ChampionSummary,
  CnBuild,
  CnTier,
  ItemMeta,
  OpggAugmentMeta,
  OpggAugmentStat,
  OpggTier,
  Rarity,
} from '../../shared/types';
import { DiskCache } from '../cache/diskCache';
import { fetchChampions, fetchItems, fetchLatestPatch } from './ddragon';
import { fetchOpggAugmentMeta, fetchOpggChampionAugments, fetchOpggTiers } from './opgg';
import { fetchCnBuild, fetchCnTiers } from './tencent101';

const ONE_HOUR = 60 * 60 * 1000;
const SIX_HOURS = 6 * 60 * 60 * 1000;

function normalizeRarity(value: number): Rarity {
  if (value === 8) return 8;
  if (value === 4) return 4;
  return 1;
}

export class DataService {
  readonly cache: DiskCache;
  private patchCheckedAt = 0;

  constructor(userDataDir: string) {
    this.cache = new DiskCache(userDataDir);
  }

  async ensurePatch(force = false): Promise<string> {
    const existing = this.cache.getCurrentPatch();
    if (!force && existing && Date.now() - this.patchCheckedAt < SIX_HOURS) {
      return existing;
    }
    try {
      const latest = await fetchLatestPatch();
      this.patchCheckedAt = Date.now();
      this.cache.setCurrentPatch(latest);
      return latest;
    } catch {
      return existing || '15.20.1';
    }
  }

  async getChampions(force = false): Promise<ChampionMeta[]> {
    const patch = await this.ensurePatch(force);
    const res = await this.cache.getOrFetch<ChampionMeta[]>({
      bucket: 'static',
      key: 'ddragon_champions',
      patchScoped: true,
      force,
      fetcher: () => fetchChampions(patch),
    });
    return res.data;
  }

  async getItems(force = false): Promise<Record<number, ItemMeta>> {
    const patch = await this.ensurePatch(force);
    const res = await this.cache.getOrFetch<Record<number, ItemMeta>>({
      bucket: 'static',
      key: 'ddragon_items',
      patchScoped: true,
      force,
      fetcher: () => fetchItems(patch),
    });
    return res.data;
  }

  async getAugmentMeta(force = false): Promise<OpggAugmentMeta[]> {
    await this.ensurePatch(force);
    const res = await this.cache.getOrFetch<OpggAugmentMeta[]>({
      bucket: 'static',
      key: 'opgg_augment_meta',
      patchScoped: true,
      force,
      fetcher: () => fetchOpggAugmentMeta(),
    });
    return res.data;
  }

  async getOpggTiers(force = false): Promise<OpggTier[]> {
    const res = await this.cache.getOrFetch<OpggTier[]>({
      bucket: 'ranking',
      key: 'opgg_tiers',
      ttlMs: ONE_HOUR,
      force,
      fetcher: () => fetchOpggTiers(),
    });
    return res.data;
  }

  async getCnTiers(force = false): Promise<CnTier[]> {
    const res = await this.cache.getOrFetch<CnTier[]>({
      bucket: 'ranking',
      key: 'cn_tiers',
      ttlMs: SIX_HOURS,
      force,
      fetcher: () => fetchCnTiers(),
    });
    return res.data;
  }

  async getChampionSummaries(force = false): Promise<ChampionSummary[]> {
    const [champions, opggTiers, cnTiers] = await Promise.all([
      this.getChampions(force),
      this.getOpggTiers(force).catch(() => [] as OpggTier[]),
      this.getCnTiers(force).catch(() => [] as CnTier[]),
    ]);

    const opggMap = new Map(opggTiers.map((t) => [t.champion_id, t]));
    const cnMap = new Map(cnTiers.map((t) => [t.championId, t]));

    return champions
      .map((c) => {
        const opgg = opggMap.get(c.id);
        const cn = cnMap.get(c.id);
        return {
          championId: c.id,
          key: c.key,
          name: c.name,
          title: c.title,
          icon: c.icon,
          opggTier: opgg?.tier,
          opggRank: opgg?.rank,
          cnWinRate: cn?.winRate,
          cnPickRate: cn?.pickRate,
          cnRank: cn?.rank,
        };
      })
      .sort((a, b) => {
        const ra = a.opggRank ?? 999;
        const rb = b.opggRank ?? 999;
        return ra - rb || a.championId - b.championId;
      });
  }

  async getChampionSummaryById(championId: number): Promise<ChampionSummary | null> {
    const all = await this.getChampionSummaries();
    return all.find((c) => c.championId === championId) ?? null;
  }

  async getChampionSummaryByKey(keyOrName: string): Promise<ChampionSummary | null> {
    const all = await this.getChampionSummaries();
    const norm = keyOrName.trim().toLowerCase();
    return (
      all.find(
        (c) =>
          c.key.toLowerCase() === norm ||
          c.name.toLowerCase() === norm ||
          c.title.toLowerCase() === norm,
      ) ?? null
    );
  }

  async getChampionDetail(championId: number, force = false): Promise<ChampionDetailData | null> {
    const patch = await this.ensurePatch(force);
    const [summary, augmentMeta, itemsById, opggStatsRes, cnBuildRes] = await Promise.all([
      this.getChampionSummaryById(championId),
      this.getAugmentMeta(force),
      this.getItems(force).catch(() => ({}) as Record<number, ItemMeta>),
      this.cache
        .getOrFetch<OpggAugmentStat[]>({
          bucket: 'ranking',
          key: `opgg_aug_${championId}`,
          ttlMs: ONE_HOUR,
          force,
          fetcher: () => fetchOpggChampionAugments(championId),
        })
        .catch(() => ({ data: [] as OpggAugmentStat[], updatedAt: Date.now(), fromCache: false })),
      this.cache
        .getOrFetch<CnBuild | null>({
          bucket: 'ranking',
          key: `cn_build_${championId}`,
          ttlMs: SIX_HOURS,
          force,
          fetcher: () => fetchCnBuild(championId),
        })
        .catch(() => ({ data: null, updatedAt: Date.now(), fromCache: false })),
    ]);

    if (!summary) return null;

    const metaMap = new Map(augmentMeta.map((m) => [m.id, m]));
    const cnAugMap = new Map((cnBuildRes.data?.augments ?? []).map((a) => [a.id, a]));

    const rawViews: Omit<AugmentView, 'rarityRank' | 'rarityTotal'>[] = opggStatsRes.data.map(
      (stat) => {
        const meta = metaMap.get(stat.id);
        const cnAug = cnAugMap.get(stat.id);
        return {
          id: stat.id,
          name: meta?.name ?? `强化 #${stat.id}`,
          key: meta?.key ?? '',
          largeIcon: meta?.largeIcon ?? '',
          smallIcon: meta?.smallIcon ?? '',
          rarity: normalizeRarity(meta?.rarity ?? 4),
          desc: meta?.desc ?? '',
          tier: stat.tier,
          performance: stat.performance,
          popular: stat.popular,
          cnGrade: cnAug?.grade,
          cnValue: cnAug?.value,
        };
      },
    );

    // Compute per-rarity ranking sorted by tier asc, performance desc, popular desc
    const byRarity = new Map<Rarity, typeof rawViews>();
    for (const v of rawViews) {
      const list = byRarity.get(v.rarity) ?? [];
      list.push(v);
      byRarity.set(v.rarity, list);
    }

    const rankMap = new Map<number, { rank: number; total: number }>();
    for (const [, list] of byRarity) {
      list.sort(
        (a, b) => a.tier - b.tier || b.performance - a.performance || b.popular - a.popular,
      );
      list.forEach((item, idx) => {
        rankMap.set(item.id, { rank: idx + 1, total: list.length });
      });
    }

    const augments: AugmentView[] = rawViews
      .map((v) => {
        const r = rankMap.get(v.id) ?? { rank: 99, total: 99 };
        return {
          ...v,
          rarityRank: r.rank,
          rarityTotal: r.total,
        };
      })
      .sort((a, b) => a.tier - b.tier || b.performance - a.performance || b.popular - a.popular);

    return {
      champion: summary,
      augments,
      cnBuild: cnBuildRes.data,
      itemsById,
      updatedAt: opggStatsRes.updatedAt,
      patch,
    };
  }

  getCacheStats(): CacheStats {
    return this.cache.getStats();
  }

  clearRankingCache(): CacheStats {
    this.cache.clearBucket('ranking');
    return this.cache.getStats();
  }

  clearAllCache(): CacheStats {
    this.cache.clearAll();
    this.patchCheckedAt = 0;
    return this.cache.getStats();
  }
}
