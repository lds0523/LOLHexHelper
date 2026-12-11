import type { OpggAugmentMeta, OpggAugmentStat, OpggTier } from '../../shared/types';
import { stripHtmlTags } from './ddragon';

const OPGG_BASE = 'https://lol-api-champion.op.gg';

async function fetchJson<T>(url: string, timeoutMs = 12000): Promise<T> {
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) LOLHelper/1.0',
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`OP.GG HTTP ${res.status} (${url})`);
  return (await res.json()) as T;
}

export async function fetchOpggTiers(): Promise<OpggTier[]> {
  const json = await fetchJson<{ data: OpggTier[] }>(
    `${OPGG_BASE}/api/contents/tiers?type=aram_mayhem&hl=zh_CN`,
  );
  return Array.isArray(json.data) ? json.data : [];
}

export async function fetchOpggAugmentMeta(): Promise<OpggAugmentMeta[]> {
  const json = await fetchJson<{ data: OpggAugmentMeta[] }>(
    `${OPGG_BASE}/api/meta/aram-augments?hl=zh_CN`,
    15000,
  );
  const raw = Array.isArray(json.data) ? json.data : [];
  return raw.map((m) => ({
    id: m.id,
    name: m.name,
    key: m.key,
    largeIcon: m.largeIcon,
    smallIcon: m.smallIcon,
    rarity: m.rarity,
    desc: stripHtmlTags(m.desc || ''),
  }));
}

export async function fetchOpggChampionAugments(championId: number): Promise<OpggAugmentStat[]> {
  const json = await fetchJson<{ data: OpggAugmentStat[] }>(
    `${OPGG_BASE}/api/contents/stats/champions/${championId}/aram-augments?hl=zh_CN`,
  );
  return Array.isArray(json.data) ? json.data : [];
}
