import type { CnAugmentStat, CnBuild, CnTier } from '../../shared/types';

const CN_BASE = 'https://mlol.qt.qq.com/go/battle_info/odp_proxy';

interface CnRaw {
  code?: number;
  data?: {
    _fieldValues?: Record<string, string>;
  };
}

function firstField(json: CnRaw): string {
  const values = Object.values(json.data?._fieldValues ?? {});
  const raw = values[0];
  if (!raw) throw new Error('国服 101 接口返回空数据');
  return raw;
}

function beijingDate(offsetDays = 0): string {
  const ms = Date.now() + 8 * 60 * 60 * 1000 + offsetDays * 24 * 60 * 60 * 1000;
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

function parseCnTierList(json: CnRaw): CnTier[] {
  const obj = JSON.parse(firstField(json)) as { listcollect?: string };
  const parts = obj.listcollect?.split('#') ?? [];
  const out: CnTier[] = [];
  for (let i = 0; i < parts.length; i++) {
    const cells = parts[i].split('_');
    if (cells.length < 5) continue;
    const championId = Number(cells[0]);
    const rank = Number(cells[1]) || i + 1;
    const winRate = Number(cells[3]);
    const pickRate = Number(cells[4]);
    if (!championId || !Number.isFinite(winRate)) continue;
    out.push({
      championId,
      winRate: winRate <= 1 ? Number((winRate * 100).toFixed(2)) : Number(winRate.toFixed(2)),
      pickRate: pickRate <= 1 ? Number((pickRate * 100).toFixed(2)) : Number(pickRate.toFixed(2)),
      rank,
      tier: rank <= 20 ? 'T0' : rank <= 55 ? 'T1' : rank <= 105 ? 'T2' : 'T3',
    });
  }
  return out;
}

function parseItemList(raw: string | undefined, limit = 1): number[][] {
  if (!raw) return [];
  return raw
    .split(';')
    .slice(0, limit)
    .map((entry) => {
      const cells = entry.split('_');
      const ids = cells[0] ?? '';
      return ids
        .split(',')
        .map(Number)
        .filter((n) => Number.isFinite(n) && n > 0);
    })
    .filter((ids) => ids.length > 0);
}

function parseFinalBuilds(raw: string | undefined, limit = 1): number[][] {
  if (!raw) return [];
  return raw
    .split(';')
    .slice(0, limit)
    .map((entry) => {
      const cells = entry.split('_');
      const ids = cells[1] ?? '';
      return ids
        .split(',')
        .map(Number)
        .filter((n) => Number.isFinite(n) && n > 0);
    })
    .filter((ids) => ids.length > 0);
}

const SKILL_MAP: Record<string, string> = { '1': 'Q', '2': 'W', '3': 'E', '4': 'R' };

function parseSkills(raw: string | undefined): { order: string[]; priority: string[] } {
  if (!raw) return { order: [], priority: [] };
  try {
    const obj = JSON.parse(raw) as Record<
      string,
      {
        qwe?: string;
        sks?: Record<string, { sk?: string; sk_s?: string }>;
      }
    >;
    const first = obj['1'] ?? obj[Object.keys(obj)[0] ?? '1'];
    if (!first) return { order: [], priority: [] };
    const priority = (first.qwe ?? '')
      .split('&')
      .map((n) => SKILL_MAP[n])
      .filter(Boolean);
    const orders = Object.values(first.sks ?? {});
    const best = orders
      .map((s) => ({ s, play: Number(s.sk_s) || 0 }))
      .sort((a, b) => b.play - a.play)[0]?.s;
    const order = (best?.sk ?? '')
      .split('&')
      .map((n) => SKILL_MAP[n])
      .filter(Boolean);
    return { order, priority };
  } catch {
    return { order: [], priority: [] };
  }
}

function parseAugments(raw: string | undefined): CnAugmentStat[] {
  if (!raw) return [];
  const out: CnAugmentStat[] = [];
  for (const part of raw.split('#')) {
    const cleaned = part.replace(/^[A-Za-z]+:/, '').replace(/^\d+:/, '');
    const cells = cleaned.split('|');
    if (cells.length < 6) continue;
    const augmentId = Number(cells[2]);
    const value = Number(cells[4]);
    const grade = cells[5];
    if (!augmentId || !Number.isFinite(value)) continue;
    if (!out.some((a) => a.id === augmentId)) {
      out.push({ id: augmentId, grade, value });
    }
  }
  return out;
}

export async function fetchCnTiers(): Promise<CnTier[]> {
  const candidates = [beijingDate(0), beijingDate(-1), beijingDate(-2), beijingDate(-3)];
  for (const date of candidates) {
    try {
      const res = await fetch(`${CN_BASE}/fuwen_aram_hero_rank_v2?dtstatdate=${date}`, {
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) continue;
      const json = (await res.json()) as CnRaw;
      const list = parseCnTierList(json);
      if (list.length >= 50) return list;
    } catch {
      // try previous date
    }
  }
  return [];
}

export async function fetchCnBuild(championId: number): Promise<CnBuild | null> {
  try {
    const res = await fetch(`${CN_BASE}/fuwen_hero_rank?championid=${championId}`, {
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as CnRaw;
    const raw = JSON.parse(firstField(json)) as {
      itemshoes?: string;
      itemout?: string;
      itemover_rec?: string;
      skill_json?: string;
      augment_json_irank?: string;
      augment_json?: string;
    };

    const startingItems = parseItemList(raw.itemout, 1)[0] ?? [];
    const coreItems = parseFinalBuilds(raw.itemover_rec, 1)[0] ?? [];
    const boots = parseItemList(raw.itemshoes, 1)[0] ?? [];
    const skills = parseSkills(raw.skill_json);
    const augments = parseAugments(raw.augment_json_irank || raw.augment_json);

    if (!startingItems.length && !coreItems.length && !skills.order.length && !augments.length) {
      return null;
    }
    return {
      startingItems,
      coreItems,
      boots,
      skillOrder: skills.order,
      skillPriority: skills.priority,
      augments,
    };
  } catch {
    return null;
  }
}
