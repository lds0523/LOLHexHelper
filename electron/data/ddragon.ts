import type { ChampionMeta, ItemMeta } from '../../shared/types';

const DDRAGON_BASE = 'https://ddragon.leagueoflegends.com';

export function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function fetchLatestPatch(): Promise<string> {
  const res = await fetch(`${DDRAGON_BASE}/api/versions.json`, {
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`DDragon versions HTTP ${res.status}`);
  const versions = (await res.json()) as string[];
  if (!Array.isArray(versions) || !versions[0]) {
    throw new Error('DDragon versions empty');
  }
  return versions[0];
}

export async function fetchChampions(patch: string): Promise<ChampionMeta[]> {
  const res = await fetch(`${DDRAGON_BASE}/cdn/${patch}/data/zh_CN/champion.json`, {
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`DDragon champion.json HTTP ${res.status}`);
  const json = (await res.json()) as {
    data: Record<string, { key: string; id: string; name: string; title: string }>;
  };

  return Object.values(json.data).map((c) => ({
    id: Number(c.key),
    key: c.id,
    name: c.title, // 在 zh_CN 下 DDragon 的 title 是 "亚索"，name 是 "疾风剑豪"
    title: c.name,
    icon: `${DDRAGON_BASE}/cdn/${patch}/img/champion/${c.id}.png`,
  }));
}

export async function fetchItems(patch: string): Promise<Record<number, ItemMeta>> {
  const res = await fetch(`${DDRAGON_BASE}/cdn/${patch}/data/zh_CN/item.json`, {
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`DDragon item.json HTTP ${res.status}`);
  const json = (await res.json()) as {
    data: Record<string, { name: string }>;
  };

  const map: Record<number, ItemMeta> = {};
  for (const [idStr, item] of Object.entries(json.data)) {
    const id = Number(idStr);
    if (!Number.isFinite(id)) continue;
    map[id] = {
      id,
      name: stripHtmlTags(item.name || ''),
      icon: `${DDRAGON_BASE}/cdn/${patch}/img/item/${id}.png`,
    };
  }
  return map;
}
