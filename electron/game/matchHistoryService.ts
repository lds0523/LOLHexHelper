import https from 'node:https';
import type {
  ChampionMeta,
  MatchPlayersState,
  PlayerMatchSummary,
  PlayerRecentGame,
} from '../../shared/types';
import type { DataService } from '../data/dataService';
import type { LcuClient } from './lcuClient';

const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes per player
const MATCH_HISTORY_TIMEOUT_MS = 8000; // CN SGP proxy routinely takes 2-6s

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface LivePlayerEntry {
  riotId?: string;
  riotIdGameName?: string;
  riotIdTagLine?: string;
  summonerName?: string;
  championName?: string;
  rawChampionName?: string;
  team?: string; // "ORDER" (teamOne) | "CHAOS" (teamTwo)
}

function fetchLivePlayerList(): Promise<LivePlayerEntry[]> {
  return new Promise((resolve) => {
    const req = https.request(
      {
        hostname: '127.0.0.1',
        port: 2999,
        path: '/liveclientdata/playerlist',
        method: 'GET',
        rejectUnauthorized: false,
        timeout: 1500,
      },
      (res) => {
        let body = '';
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          if (res.statusCode === 200) {
            try {
              const parsed = JSON.parse(body);
              resolve(Array.isArray(parsed) ? (parsed as LivePlayerEntry[]) : []);
              return;
            } catch {
              // fall through
            }
          }
          resolve([]);
        });
      },
    );
    req.on('error', () => resolve([]));
    req.on('timeout', () => {
      req.destroy();
      resolve([]);
    });
    req.end();
  });
}

const TIER_CN: Record<string, string> = {
  IRON: '黑铁',
  BRONZE: '青铜',
  SILVER: '白银',
  GOLD: '黄金',
  PLATINUM: '铂金',
  EMERALD: '翡翠',
  DIAMOND: '钻石',
  MASTER: '大师',
  GRANDMASTER: '宗师',
  CHALLENGER: '王者',
};

const QUEUE_CN: Record<number, string> = {
  450: '极地',
  2400: '海克斯',
};

const TARGET_ARAM_GAMES = 20;
const PAGE_SIZE = 20;
const MAX_PAGES = 3; // Up to 60 recent matches scanned to fill 20 pure ARAM/KIWI games

function isAramOrKiwiGame(queueId?: number, gameMode?: string, mapId?: number): boolean {
  // mapId 12 is Howling Abyss (嚎哭深渊) — covers ALL ARAM & Hextech ARAM queues on CN & Global!
  if (mapId === 12) return true;
  if (queueId === 450 || queueId === 2400) return true;
  const mode = (gameMode ?? '').toUpperCase();
  return mode === 'ARAM' || mode === 'KIWI';
}

interface RawPlayerSlot {
  puuid?: string;
  summonerId?: number;
  summonerName?: string;
  gameName?: string;
  tagLine?: string;
  championId: number;
}

interface CacheEntry {
  at: number;
  rankText: string;
  wins: number;
  losses: number;
  totalGames: number;
  winRate: number | null;
  avgKills: number;
  avgDeaths: number;
  avgAssists: number;
  kda: number;
  streak: number;
  recentOutcomes: boolean[];
  recentGames: PlayerRecentGame[];
  allGameIds: number[]; // Used for premade squad detection (shared recent gameIds)
  privacyHidden: boolean;
}

function detectPremadeGroups(
  team: PlayerMatchSummary[],
  gameIdsByPuuid: Map<string, Set<number>>,
): void {
  const n = team.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };

  for (let i = 0; i < n; i++) {
    const setA = gameIdsByPuuid.get(team[i].puuid);
    if (!setA || setA.size === 0) continue;
    for (let j = i + 1; j < n; j++) {
      const setB = gameIdsByPuuid.get(team[j].puuid);
      if (!setB || setB.size === 0) continue;
      let shared = 0;
      for (const gid of setA) {
        if (setB.has(gid)) {
          shared++;
          if (shared >= 2) break; // Played together >= 2 times recently -> premade squad!
        }
      }
      if (shared >= 2) {
        union(i, j);
      }
    }
  }

  const groups = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    const arr = groups.get(r) ?? [];
    arr.push(i);
    groups.set(r, arr);
  }

  let groupIndex = 1;
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    for (const idx of members) {
      team[idx].premadeGroup = groupIndex;
      team[idx].premadeSize = members.length;
    }
    groupIndex++;
  }
}

function calcTeamAvgWinRate(team: PlayerMatchSummary[]): number | null {
  const valid = team.filter((p) => !p.privacyHidden && p.winRate !== null);
  if (valid.length === 0) return null;
  const sum = valid.reduce((acc, p) => acc + (p.winRate ?? 0), 0);
  return Number((sum / valid.length).toFixed(1));
}

function formatRank(ranked: {
  queueMap?: Record<
    string,
    { tier?: string; division?: string; leaguePoints?: number }
  >;
} | null): string {
  const solo = ranked?.queueMap?.RANKED_SOLO_5x5;
  const flex = ranked?.queueMap?.RANKED_FLEX_SR;
  const pick =
    solo?.tier && solo.tier !== 'NONE' && solo.tier !== 'UNRANKED'
      ? solo
      : flex?.tier && flex.tier !== 'NONE' && flex.tier !== 'UNRANKED'
        ? flex
        : null;
  if (!pick || !pick.tier) return '未定级';
  const cn = TIER_CN[pick.tier.toUpperCase()] ?? pick.tier;
  if (['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(pick.tier.toUpperCase())) {
    return `${cn} ${pick.leaguePoints ?? 0}点`;
  }
  return `${cn} ${pick.division ?? ''}`.trim();
}

export class MatchHistoryService {
  private readonly lcu: LcuClient;
  private readonly dataService: DataService;
  private readonly playerCache = new Map<string, CacheEntry>();
  private readonly onLog?: (msg: string) => void;
  private inFlight: Promise<MatchPlayersState> | null = null;

  constructor(lcu: LcuClient, dataService: DataService, onLog?: (msg: string) => void) {
    this.lcu = lcu;
    this.dataService = dataService;
    this.onLog = onLog;
  }

  clearCache(): void {
    this.playerCache.clear();
  }

  async fetchMatchPlayers(force = false): Promise<MatchPlayersState> {
    if (this.inFlight) {
      const prev = await this.inFlight;
      // Reuse in-flight result directly if already synced with Live Client order (or not in-game)
      if (!force && (prev.liveOrderSynced || prev.phase !== 'ingame')) {
        return prev;
      }
    }
    const p = this.doFetchMatchPlayers(force);
    this.inFlight = p;
    try {
      return await p;
    } finally {
      if (this.inFlight === p) this.inFlight = null;
    }
  }

  private async doFetchMatchPlayers(force = false): Promise<MatchPlayersState> {
    const ok = await this.lcu.ensureConnected();
    if (!ok) {
      return {
        phase: 'idle',
        allyTeam: [],
        enemyTeam: [],
        topRowTeam: [],
        bottomRowTeam: [],
        allyAvgWinRate: null,
        enemyAvgWinRate: null,
        updatedAt: Date.now(),
        error: '未连接到 LOL 客户端（请确保客户端已启动且以管理员运行）',
      };
    }

    const [champions, currentSummoner, phase] = await Promise.all([
      this.dataService.getChampions().catch(() => [] as ChampionMeta[]),
      this.lcu
        .request<{ puuid?: string; summonerId?: number; gameName?: string; tagLine?: string }>(
          '/lol-summoner/v1/current-summoner',
        )
        .catch(() => null),
      this.lcu.request<string>('/lol-gameflow/v1/gameflow-phase').catch(() => 'None'),
    ]);

    const champById = new Map(champions.map((c) => [c.id, c]));
    const myPuuid = currentSummoner?.puuid ?? '';
    const mySummonerId = currentSummoner?.summonerId ?? 0;

    let allyRaw: RawPlayerSlot[] = [];
    let enemyRaw: RawPlayerSlot[] = [];
    let meInTeam2 = false;
    let liveOrderSynced = false;
    let outPhase: 'idle' | 'champselect' | 'ingame' = 'idle';

    if (phase === 'ChampSelect') {
      outPhase = 'champselect';
      const cs = await this.lcu
        .request<{
          myTeam?: Array<{
            puuid?: string;
            summonerId?: number;
            championId?: number;
            championPickIntent?: number;
          }>;
        }>('/lol-champ-select/v1/session')
        .catch(() => null);
      allyRaw = (cs?.myTeam ?? []).map((m) => ({
        puuid: m.puuid,
        summonerId: m.summonerId,
        championId: m.championId || m.championPickIntent || 0,
      }));
    } else if (phase === 'InProgress' || phase === 'GameStart' || phase === 'Reconnect') {
      outPhase = 'ingame';
      const gf = await this.lcu
        .request<{
          gameData?: {
            teamOne?: Array<{
              puuid?: string;
              summonerId?: number;
              summonerName?: string;
              championId?: number;
            }>;
            teamTwo?: Array<{
              puuid?: string;
              summonerId?: number;
              summonerName?: string;
              championId?: number;
            }>;
          };
        }>('/lol-gameflow/v1/session')
        .catch(() => null);

      const t1: RawPlayerSlot[] = (gf?.gameData?.teamOne ?? []).map((p) => ({
        puuid: p.puuid,
        summonerId: p.summonerId,
        summonerName: p.summonerName,
        championId: p.championId ?? 0,
      }));
      const t2: RawPlayerSlot[] = (gf?.gameData?.teamTwo ?? []).map((p) => ({
        puuid: p.puuid,
        summonerId: p.summonerId,
        summonerName: p.summonerName,
        championId: p.championId ?? 0,
      }));

      // Always query Live Client playerlist when available:
      // 1) Supplements any player missing from LCU gameData.teamOne/teamTwo
      // 2) Reorders teamOne (ORDER) and teamTwo (CHAOS) into the EXACT left-to-right order of the LOL loading screen!
      const livePlayers = await fetchLivePlayerList();
      if (livePlayers.length > 0) {
        const champByKey = new Map<string, number>();
        const champByName = new Map<string, number>();
        for (const c of champions) {
          champByKey.set(c.key.toLowerCase(), c.id);
          champByName.set(c.name.toLowerCase(), c.id);
        }

        const resolveLiveChampId = (lp: LivePlayerEntry): number => {
          if (lp.rawChampionName) {
            const key = lp.rawChampionName.split('_').pop()?.toLowerCase() ?? '';
            const cid = champByKey.get(key);
            if (cid) return cid;
          }
          if (lp.championName) {
            const cid = champByName.get(lp.championName.toLowerCase());
            if (cid) return cid;
          }
          return 0;
        };

        const alignTeamWithLive = (
          lcuList: RawPlayerSlot[],
          teamCode: 'ORDER' | 'CHAOS',
        ): RawPlayerSlot[] => {
          const teamLive = livePlayers.filter(
            (lp) => (lp.team ?? '').toUpperCase() === teamCode,
          );
          if (teamLive.length === 0) return lcuList;

          const remaining = [...lcuList];
          const ordered: RawPlayerSlot[] = [];

          for (const lp of teamLive) {
            const cid = resolveLiveChampId(lp);
            const fullName = (
              lp.riotId ||
              (lp.riotIdGameName && lp.riotIdTagLine
                ? `${lp.riotIdGameName}#${lp.riotIdTagLine}`
                : lp.summonerName || '')
            ).toLowerCase();
            const shortName = (lp.riotIdGameName || lp.summonerName || '').toLowerCase();

            // Prefer matching by championId (unique per team in ARAM), fallback to name
            let matchIdx =
              cid > 0 ? remaining.findIndex((r) => r.championId === cid) : -1;
            if (matchIdx < 0 && (fullName || shortName)) {
              matchIdx = remaining.findIndex((r) => {
                const rn = (r.summonerName ?? '').toLowerCase();
                if (!rn) return false;
                return rn === fullName || rn === shortName || rn.startsWith(`${shortName}#`);
              });
            }

            if (matchIdx >= 0) {
              ordered.push(remaining.splice(matchIdx, 1)[0]);
            } else {
              ordered.push({
                summonerName:
                  lp.riotId ||
                  (lp.riotIdGameName && lp.riotIdTagLine
                    ? `${lp.riotIdGameName}#${lp.riotIdTagLine}`
                    : lp.summonerName || ''),
                gameName: lp.riotIdGameName,
                tagLine: lp.riotIdTagLine,
                championId: cid,
              });
            }
          }

          // Append any leftover LCU slots just in case
          for (const r of remaining) {
            if (ordered.length < 5) ordered.push(r);
          }
          return ordered;
        };

        const aligned1 = alignTeamWithLive(t1, 'ORDER');
        const aligned2 = alignTeamWithLive(t2, 'CHAOS');
        t1.splice(0, t1.length, ...aligned1);
        t2.splice(0, t2.length, ...aligned2);
        liveOrderSynced = true;
      }

      meInTeam2 = t2.some(
        (p) =>
          (myPuuid && p.puuid === myPuuid) ||
          (mySummonerId > 0 && p.summonerId === mySummonerId),
      );
      allyRaw = meInTeam2 ? t2 : t1;
      enemyRaw = meInTeam2 ? t1 : t2;
    } else {
      return {
        phase: 'idle',
        allyTeam: [],
        enemyTeam: [],
        topRowTeam: [],
        bottomRowTeam: [],
        allyAvgWinRate: null,
        enemyAvgWinRate: null,
        updatedAt: Date.now(),
        error: '当前未在选人或对局中，进入选人/加载界面后即可查看战绩',
      };
    }

    // Run all players through a single low-concurrency queue (max 2) so CN LCU/SGP isn't rate-limited
    const combinedSlots: Array<{ team: 'ally' | 'enemy'; idx: number; slot: RawPlayerSlot }> = [
      ...allyRaw.map((slot, idx) => ({ team: 'ally' as const, idx, slot })),
      ...enemyRaw.map((slot, idx) => ({ team: 'enemy' as const, idx, slot })),
    ];
    const allyTeam: PlayerMatchSummary[] = new Array(allyRaw.length);
    const enemyTeam: PlayerMatchSummary[] = new Array(enemyRaw.length);
    const errorNotes: string[] = [];

    let cursor = 0;
    const concurrency = 2;
    const worker = async (workerId: number) => {
      if (workerId > 0) await sleep(120);
      while (cursor < combinedSlots.length) {
        const item = combinedSlots[cursor++];
        const summary = await this.buildPlayerSummary(
          item.slot,
          champById,
          myPuuid,
          mySummonerId,
          force,
          errorNotes,
        );
        if (item.team === 'ally') allyTeam[item.idx] = summary;
        else enemyTeam[item.idx] = summary;
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(concurrency, combinedSlots.length) }, (_, i) => worker(i)),
    );

    // Build gameId map from cache for zero-cost local premade squad detection
    const gameIdsByPuuid = new Map<string, Set<number>>();
    for (const p of [...allyTeam, ...enemyTeam]) {
      const c = this.playerCache.get(p.puuid);
      if (c && c.allGameIds.length > 0) {
        gameIdsByPuuid.set(p.puuid, new Set(c.allGameIds));
      }
    }
    detectPremadeGroups(allyTeam, gameIdsByPuuid);
    detectPremadeGroups(enemyTeam, gameIdsByPuuid);

    // Loading screen is fixed Blue (teamOne / ORDER) on top, Red (teamTwo / CHAOS) on bottom
    const topRowTeam = outPhase === 'ingame' ? (meInTeam2 ? enemyTeam : allyTeam) : allyTeam;
    const bottomRowTeam = outPhase === 'ingame' ? (meInTeam2 ? allyTeam : enemyTeam) : [];

    const withStats = [...allyTeam, ...enemyTeam].filter((p) => p.winRate !== null).length;
    const hidden = [...allyTeam, ...enemyTeam].filter((p) => p.privacyHidden).length;
    const errSuffix = errorNotes.length > 0 ? ` errs=${errorNotes.length} (${errorNotes[0]})` : '';
    const topNames = topRowTeam.map((p) => p.championName).join(',');
    const botNames = bottomRowTeam.map((p) => p.championName).join(',');
    this.onLog?.(
      `[MatchHistory] phase=${outPhase} liveSync=${liveOrderSynced} ally=${allyTeam.length} enemy=${enemyTeam.length} withStats=${withStats} hidden=${hidden}${errSuffix} top=[${topNames}] bot=[${botNames}]`,
    );

    return {
      phase: outPhase,
      allyTeam,
      enemyTeam,
      topRowTeam,
      bottomRowTeam,
      liveOrderSynced,
      allyAvgWinRate: calcTeamAvgWinRate(allyTeam),
      enemyAvgWinRate: calcTeamAvgWinRate(enemyTeam),
      updatedAt: Date.now(),
    };
  }

  private async buildPlayerSummary(
    slot: RawPlayerSlot,
    champById: Map<number, ChampionMeta>,
    myPuuid: string,
    mySummonerId: number,
    force: boolean,
    errorNotes: string[],
  ): Promise<PlayerMatchSummary> {
    let puuid = slot.puuid ?? '';
    let displayName = slot.summonerName || '';

    // Resolve summoner info (puuid + Riot ID) if missing
    if ((!puuid || !displayName) && slot.summonerId && slot.summonerId > 0) {
      const sum = await this.lcu
        .request<{
          puuid?: string;
          gameName?: string;
          tagLine?: string;
          displayName?: string;
        }>(`/lol-summoner/v1/summoners/${slot.summonerId}`, 4000)
        .catch(() => null);
      if (sum) {
        puuid = puuid || sum.puuid || '';
        displayName =
          sum.gameName && sum.tagLine
            ? `${sum.gameName}#${sum.tagLine}`
            : sum.gameName || sum.displayName || displayName;
      }
    } else if (puuid && !displayName) {
      const sum = await this.lcu
        .request<{
          gameName?: string;
          tagLine?: string;
          displayName?: string;
        }>(`/lol-summoner/v1/summoners/by-puuid/${puuid}`, 4000)
        .catch(() => null);
      if (sum) {
        displayName =
          sum.gameName && sum.tagLine
            ? `${sum.gameName}#${sum.tagLine}`
            : sum.gameName || sum.displayName || displayName;
      }
    } else if (!puuid && (displayName || (slot.gameName && slot.tagLine))) {
      // Try Riot ID alias lookup first (gameName#tagLine), then legacy summoner name
      let gName = slot.gameName || '';
      let tLine = slot.tagLine || '';
      if (!gName && displayName.includes('#')) {
        const idx = displayName.lastIndexOf('#');
        gName = displayName.slice(0, idx);
        tLine = displayName.slice(idx + 1);
      }
      if (gName && tLine) {
        const alias = await this.lcu
          .request<{ puuid?: string; gameName?: string; tagLine?: string }>(
            `/lol-summoner/v1/alias/lookup?gameName=${encodeURIComponent(gName)}&tagLine=${encodeURIComponent(tLine)}`,
            4000,
          )
          .catch(() => null);
        if (alias?.puuid) {
          puuid = alias.puuid;
          displayName = `${alias.gameName || gName}#${alias.tagLine || tLine}`;
        }
      }
      if (!puuid && displayName) {
        const sum = await this.lcu
          .request<{
            puuid?: string;
            gameName?: string;
            tagLine?: string;
          }>(`/lol-summoner/v1/summoners?name=${encodeURIComponent(displayName)}`, 4000)
          .catch(() => null);
        if (sum?.puuid) {
          puuid = sum.puuid;
          if (sum.gameName && sum.tagLine) {
            displayName = `${sum.gameName}#${sum.tagLine}`;
          }
        }
      }
    }

    const champ = champById.get(slot.championId);
    const isMe = Boolean(
      (myPuuid && puuid === myPuuid) ||
        (mySummonerId > 0 && slot.summonerId === mySummonerId),
    );

    const base: Omit<
      PlayerMatchSummary,
      | 'rankText'
      | 'wins'
      | 'losses'
      | 'totalGames'
      | 'winRate'
      | 'avgKills'
      | 'avgDeaths'
      | 'avgAssists'
      | 'kda'
      | 'streak'
      | 'recentOutcomes'
      | 'recentGames'
      | 'privacyHidden'
      | 'cachedAt'
    > = {
      puuid,
      displayName: displayName || '匿名召唤师',
      championId: slot.championId,
      championName: champ?.name ?? (slot.championId ? `英雄#${slot.championId}` : '选人中'),
      championIcon: champ?.icon ?? '',
      isMe,
    };

    if (!puuid) {
      return {
        ...base,
        rankText: '-',
        wins: 0,
        losses: 0,
        totalGames: 0,
        winRate: null,
        avgKills: 0,
        avgDeaths: 0,
        avgAssists: 0,
        kda: 0,
        streak: 0,
        recentOutcomes: [],
        recentGames: [],
        privacyHidden: true,
        cachedAt: Date.now(),
      };
    }

    const cached = this.playerCache.get(puuid);
    if (!force && cached && Date.now() - cached.at < CACHE_TTL_MS) {
      return {
        ...base,
        rankText: cached.rankText,
        wins: cached.wins,
        losses: cached.losses,
        totalGames: cached.totalGames,
        winRate: cached.winRate,
        avgKills: cached.avgKills,
        avgDeaths: cached.avgDeaths,
        avgAssists: cached.avgAssists,
        kda: cached.kda,
        streak: cached.streak,
        recentOutcomes: cached.recentOutcomes,
        recentGames: cached.recentGames,
        privacyHidden: cached.privacyHidden,
        cachedAt: cached.at,
      };
    }

    type LcuMatchHistoryResp = {
      games?: {
        games?: Array<{
          gameId?: number;
          mapId?: number;
          queueId?: number;
          gameMode?: string;
          gameDuration?: number;
          participants?: Array<{
            championId?: number;
            stats?: {
              win?: boolean;
              kills?: number;
              deaths?: number;
              assists?: number;
            };
          }>;
        }>;
      };
    };

    const rankedPromise = this.lcu
      .request<{
        queueMap?: Record<
          string,
          { tier?: string; division?: string; leaguePoints?: number }
        >;
      }>(`/lol-ranked/v1/ranked-stats/${puuid}`, 5000)
      .catch(() => null);

    // Fetch up to 3 pages (20/page = 60 games max) until we have 20 pure ARAM/KIWI games
    const aramGames: NonNullable<NonNullable<LcuMatchHistoryResp['games']>['games']> = [];
    const allGameIds: number[] = [];
    let anyHistoryReturned = false;
    let transientFailure = false;

    for (let page = 0; page < MAX_PAGES; page++) {
      const beg = page * PAGE_SIZE;
      const end = beg + PAGE_SIZE - 1;
      const endpoint = `/lol-match-history/v1/products/lol/${puuid}/matches?begIndex=${beg}&endIndex=${end}`;

      let resp: LcuMatchHistoryResp | null = null;
      let lastErrMsg = '';
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          resp = await this.lcu.request<LcuMatchHistoryResp>(endpoint, MATCH_HISTORY_TIMEOUT_MS);
          lastErrMsg = '';
          break;
        } catch (err) {
          lastErrMsg = err instanceof Error ? err.message : String(err);
          // HTTP 403/404 means genuinely private or unavailable -> no retry
          if (lastErrMsg.includes('HTTP 403') || lastErrMsg.includes('HTTP 404')) {
            break;
          }
          // Timeout / 429 / 5xx -> retry once after brief backoff
          if (attempt === 0) {
            await sleep(600);
          }
        }
      }

      if (lastErrMsg) {
        errorNotes.push(`${displayName || puuid.slice(0, 8)}:${lastErrMsg}`);
        if (!lastErrMsg.includes('HTTP 403') && !lastErrMsg.includes('HTTP 404')) {
          transientFailure = true;
        }
        break;
      }

      const batch = resp?.games?.games ?? [];
      if (batch.length === 0) break;
      anyHistoryReturned = true;

      for (const g of batch) {
        if (g.gameId) allGameIds.push(g.gameId);
        if ((g.gameDuration ?? 300) < 240) continue; // filter remakes (<4 min)
        if (!isAramOrKiwiGame(g.queueId, g.gameMode, g.mapId)) continue; // keep ONLY Howling Abyss ARAM / Hextech ARAM
        aramGames.push(g);
        if (aramGames.length >= TARGET_ARAM_GAMES) break;
      }

      if (aramGames.length >= TARGET_ARAM_GAMES || batch.length < PAGE_SIZE) {
        break;
      }
      await sleep(100);
    }

    const ranked = await rankedPromise;
    const rankText = formatRank(ranked);

    if (aramGames.length === 0) {
      const entry: CacheEntry = {
        at: Date.now(),
        rankText,
        wins: 0,
        losses: 0,
        totalGames: 0,
        winRate: null,
        avgKills: 0,
        avgDeaths: 0,
        avgAssists: 0,
        kda: 0,
        streak: 0,
        recentOutcomes: [],
        recentGames: [],
        allGameIds,
        privacyHidden: !anyHistoryReturned,
      };
      // Never poison the 30-min cache with a transient timeout/429 error!
      if (!transientFailure) {
        this.playerCache.set(puuid, entry);
      }
      return { ...base, ...entry, cachedAt: entry.at };
    }

    let wins = 0;
    let losses = 0;
    let totalK = 0;
    let totalD = 0;
    let totalA = 0;
    const recentOutcomes: boolean[] = [];
    const recentGames: PlayerRecentGame[] = [];

    for (const g of aramGames.slice(0, TARGET_ARAM_GAMES)) {
      const p = g.participants?.[0];
      const st = p?.stats;
      if (!st) continue;
      const win = Boolean(st.win);
      const kills = st.kills ?? 0;
      const deaths = st.deaths ?? 0;
      const assists = st.assists ?? 0;

      if (win) wins++;
      else losses++;
      totalK += kills;
      totalD += deaths;
      totalA += assists;
      recentOutcomes.push(win);

      const gChamp = champById.get(p?.championId ?? 0);
      recentGames.push({
        gameId: g.gameId ?? 0,
        championId: p?.championId ?? 0,
        championName: gChamp?.name ?? '',
        championIcon: gChamp?.icon ?? '',
        win,
        kills,
        deaths,
        assists,
        queueLabel: QUEUE_CN[g.queueId ?? 0] ?? (g.gameMode === 'KIWI' ? '海克斯' : '极地'),
      });
    }

    const totalGames = wins + losses;
    const winRate = totalGames > 0 ? Number(((wins / totalGames) * 100).toFixed(1)) : null;
    const avgKills = totalGames > 0 ? Number((totalK / totalGames).toFixed(1)) : 0;
    const avgDeaths = totalGames > 0 ? Number((totalD / totalGames).toFixed(1)) : 0;
    const avgAssists = totalGames > 0 ? Number((totalA / totalGames).toFixed(1)) : 0;
    const kda = totalGames > 0 ? Number(((totalK + totalA) / Math.max(1, totalD)).toFixed(2)) : 0;

    // Compute current win/loss streak from newest ARAM game
    let streak = 0;
    if (recentOutcomes.length > 0) {
      const first = recentOutcomes[0];
      for (const o of recentOutcomes) {
        if (o === first) streak += first ? 1 : -1;
        else break;
      }
    }

    const entry: CacheEntry = {
      at: Date.now(),
      rankText,
      wins,
      losses,
      totalGames,
      winRate,
      avgKills,
      avgDeaths,
      avgAssists,
      kda,
      streak,
      recentOutcomes,
      recentGames,
      allGameIds,
      privacyHidden: false,
    };
    this.playerCache.set(puuid, entry);
    return { ...base, ...entry, cachedAt: entry.at };
  }
}
