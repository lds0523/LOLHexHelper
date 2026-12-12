import { execFile } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

interface LcuCredentials {
  port: number;
  password: string;
}

export interface LcuChampSelectSnapshot {
  connected: boolean;
  needsAdmin: boolean;
  gameflowPhase: string;
  inChampSelect: boolean;
  myChampionId: number | null;
  cardChampionIds: number[];
  benchChampionIds: number[];
  teammateChampionIds: number[];
  debugInfo?: string;
}

const LOCKFILE_SUBPATHS = [
  'WeGameApps\\英雄联盟\\LeagueClient\\lockfile',
  'Program Files\\Tencent\\英雄联盟\\LeagueClient\\lockfile',
  'Program Files (x86)\\Tencent\\英雄联盟\\LeagueClient\\lockfile',
  '英雄联盟\\LeagueClient\\lockfile',
  'Riot Games\\League of Legends\\lockfile',
];

export class LcuClient {
  private creds: LcuCredentials | null = null;
  private timer: NodeJS.Timeout | null = null;
  private lastKey = '';
  private paused = false;
  private lastDiscoverAt = 0;
  private onUpdate: (snapshot: LcuChampSelectSnapshot) => void;

  constructor(onUpdate: (snapshot: LcuChampSelectSnapshot) => void) {
    this.onUpdate = onUpdate;
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
  }

  start(): void {
    if (this.timer) return;
    void this.poll();
    this.timer = setInterval(() => void this.poll(), 2000);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async discoverCredentials(): Promise<{
    creds: LcuCredentials | null;
    needsAdmin: boolean;
  }> {
    let processExists = false;
    // 1. Try reading process command line (works when permissions match)
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          "$p = Get-CimInstance Win32_Process -Filter \"name='LeagueClientUx.exe'\"; if ($p) { Write-Output 'EXISTS'; Write-Output $p.CommandLine }",
        ],
        { timeout: 3000 },
      );
      if (stdout.includes('EXISTS')) {
        processExists = true;
      }
      const portMatch = stdout.match(/--app-port=(\d+)/);
      const tokenMatch = stdout.match(/--remoting-auth-token=([\w-]+)/);
      if (portMatch && tokenMatch) {
        return {
          creds: { port: Number(portMatch[1]), password: tokenMatch[1] },
          needsAdmin: false,
        };
      }
    } catch {
      // Fallback to lockfile
    }

    // 2. Fallback: scan all mounted Windows drives (C..Z) for non-empty lockfile
    for (let code = 67; code <= 90; code++) {
      const drive = `${String.fromCharCode(code)}:\\`;
      if (!fs.existsSync(drive)) continue;
      for (const sub of LOCKFILE_SUBPATHS) {
        const p = `${drive}${sub}`;
        try {
          if (!fs.existsSync(p)) continue;
          const content = fs.readFileSync(p, 'utf-8').trim();
          const parts = content.split(':');
          if (parts.length >= 4) {
            const port = Number(parts[2]);
            const password = parts[3];
            if (port > 0 && password) {
              return { creds: { port, password }, needsAdmin: false };
            }
          }
        } catch {
          // ignore locked/unreadable file
        }
      }
    }

    return { creds: null, needsAdmin: processExists };
  }

  async ensureConnected(): Promise<boolean> {
    if (this.creds) return true;
    const discovered = await this.discoverCredentials();
    this.creds = discovered.creds;
    return Boolean(this.creds);
  }

  request<T>(endpoint: string, timeoutMs = 2500): Promise<T> {
    return new Promise((resolve, reject) => {
      if (!this.creds) {
        reject(new Error('No LCU credentials'));
        return;
      }
      const auth = Buffer.from(`riot:${this.creds.password}`).toString('base64');
      const req = https.request(
        {
          hostname: '127.0.0.1',
          port: this.creds.port,
          path: endpoint,
          method: 'GET',
          rejectUnauthorized: false,
          headers: { Authorization: `Basic ${auth}` },
          timeout: timeoutMs,
        },
        (res) => {
          let body = '';
          res.on('data', (chunk) => {
            body += chunk;
          });
          res.on('end', () => {
            if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
              try {
                resolve(JSON.parse(body) as T);
              } catch {
                resolve(body as unknown as T);
              }
            } else {
              reject(new Error(`LCU HTTP ${res.statusCode}`));
            }
          });
        },
      );
      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy(new Error('LCU timeout'));
      });
      req.end();
    });
  }

  private emitIfChanged(snapshot: LcuChampSelectSnapshot): void {
    const key = JSON.stringify(snapshot);
    if (key !== this.lastKey) {
      this.lastKey = key;
      this.onUpdate(snapshot);
    }
  }

  private async poll(): Promise<void> {
    if (this.paused) return;
    if (!this.creds) {
      // Never spawn PowerShell more than once every 10 seconds while disconnected
      if (Date.now() - this.lastDiscoverAt < 10000) return;
      this.lastDiscoverAt = Date.now();
      const discovered = await this.discoverCredentials();
      this.creds = discovered.creds;
      if (!this.creds) {
        this.emitIfChanged({
          connected: false,
          needsAdmin: discovered.needsAdmin,
          gameflowPhase: 'None',
          inChampSelect: false,
          myChampionId: null,
          cardChampionIds: [],
          benchChampionIds: [],
          teammateChampionIds: [],
        });
        return;
      }
    }

    try {
      const phase = await this.request<string>('/lol-gameflow/v1/gameflow-phase');
      if (phase !== 'ChampSelect') {
        this.emitIfChanged({
          connected: true,
          needsAdmin: false,
          gameflowPhase: phase,
          inChampSelect: false,
          myChampionId: null,
          cardChampionIds: [],
          benchChampionIds: [],
          teammateChampionIds: [],
        });
        return;
      }

      const session = await this.request<{
        localPlayerCellId: number;
        myTeam?: Array<{ cellId: number; championId: number; championPickIntent?: number }>;
        benchChampions?: Array<{ championId: number }>;
        subsetChampionList?: number[];
        [key: string]: unknown;
      }>('/lol-champ-select/v1/session');

      const myTeam = session.myTeam ?? [];
      const me = myTeam.find((m) => m.cellId === session.localPlayerCellId);
      const myChampionId = me ? me.championId || me.championPickIntent || null : null;
      const teammateChampionIds = myTeam
        .filter((m) => m.cellId !== session.localPlayerCellId)
        .map((m) => m.championId)
        .filter((id) => id > 0);
      const benchChampionIds = (session.benchChampions ?? [])
        .map((b) => b.championId)
        .filter((id) => id > 0);

      // Query ARAM Mayhem center 2-3 champion cards via subset-champion-list / pickable-champion-ids
      let cardChampionIds: number[] = [];
      let cardSource = 'none';
      if (Array.isArray(session.subsetChampionList) && session.subsetChampionList.length > 0) {
        cardChampionIds = session.subsetChampionList.filter((id) => id > 0);
        cardSource = 'session.subsetChampionList';
      } else {
        const subset = await this.request<number[]>(
          '/lol-lobby-team-builder/champ-select/v1/subset-champion-list',
        ).catch(() => null);
        if (Array.isArray(subset) && subset.length > 0 && subset.length <= 6) {
          cardChampionIds = subset.filter((id) => id > 0);
          cardSource = 'subset-champion-list';
        } else {
          const pickable = await this.request<number[]>(
            '/lol-champ-select/v1/pickable-champion-ids',
          ).catch(() => null);
          if (Array.isArray(pickable) && pickable.length > 0 && pickable.length <= 6) {
            cardChampionIds = pickable.filter((id) => id > 0);
            cardSource = 'pickable-champion-ids';
          }
        }
      }

      this.emitIfChanged({
        connected: true,
        needsAdmin: false,
        gameflowPhase: 'ChampSelect',
        inChampSelect: true,
        myChampionId: myChampionId && myChampionId > 0 ? myChampionId : null,
        cardChampionIds,
        benchChampionIds,
        teammateChampionIds,
        debugInfo: `cards=${cardChampionIds.join(',')}(${cardSource}) bench=${benchChampionIds.join(',')} keys=${Object.keys(session).join(',')}`,
      });
    } catch {
      // Connection lost, re-discover next tick
      this.creds = null;
      this.emitIfChanged({
        connected: false,
        needsAdmin: false,
        gameflowPhase: 'None',
        inChampSelect: false,
        myChampionId: null,
        cardChampionIds: [],
        benchChampionIds: [],
        teammateChampionIds: [],
      });
    }
  }
}
