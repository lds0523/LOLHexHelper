import https from 'node:https';

export interface LiveGameSnapshot {
  inGame: boolean;
  /** True only after the loading screen finishes and gameTime starts ticking (>= 2s) */
  matchStarted: boolean;
  championKey: string | null; // e.g. "Yasuo" or localized championName
  gameMode: string | null;
}

export class LiveClient {
  private timer: NodeJS.Timeout | null = null;
  private lastKey = '';
  private onUpdate: (snapshot: LiveGameSnapshot) => void;

  constructor(onUpdate: (snapshot: LiveGameSnapshot) => void) {
    this.onUpdate = onUpdate;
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

  private fetchAllGameData(): Promise<{
    activePlayer?: { riotId?: string; summonerName?: string };
    allPlayers?: Array<{
      riotId?: string;
      summonerName?: string;
      championName?: string;
      rawChampionName?: string;
    }>;
    gameData?: { gameMode?: string; gameTime?: number };
  }> {
    return new Promise((resolve, reject) => {
      const req = https.request(
        {
          hostname: '127.0.0.1',
          port: 2999,
          path: '/liveclientdata/allgamedata',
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
                resolve(JSON.parse(body));
              } catch (e) {
                reject(e);
              }
            } else {
              reject(new Error(`LiveClient HTTP ${res.statusCode}`));
            }
          });
        },
      );
      req.on('error', reject);
      req.on('timeout', () => req.destroy(new Error('LiveClient timeout')));
      req.end();
    });
  }

  private emitIfChanged(snapshot: LiveGameSnapshot): void {
    const key = JSON.stringify(snapshot);
    if (key !== this.lastKey) {
      this.lastKey = key;
      this.onUpdate(snapshot);
    }
  }

  private async poll(): Promise<void> {
    try {
      const data = await this.fetchAllGameData();
      const activeRiotId = data.activePlayer?.riotId;
      const activeName = data.activePlayer?.summonerName;
      const players = data.allPlayers ?? [];
      const me = players.find(
        (p) =>
          (activeRiotId && p.riotId === activeRiotId) ||
          (activeName && p.summonerName === activeName),
      );

      let championKey: string | null = null;
      if (me?.rawChampionName) {
        // e.g. "game_character_displayname_Yasuo" -> "Yasuo"
        const parts = me.rawChampionName.split('_');
        championKey = parts[parts.length - 1] || me.championName || null;
      } else if (me?.championName) {
        championKey = me.championName;
      }

      const gameTime = data.gameData?.gameTime ?? 0;
      this.emitIfChanged({
        inGame: true,
        matchStarted: gameTime >= 2,
        championKey,
        gameMode: data.gameData?.gameMode ?? null,
      });
    } catch {
      this.emitIfChanged({
        inGame: false,
        matchStarted: false,
        championKey: null,
        gameMode: null,
      });
    }
  }
}
