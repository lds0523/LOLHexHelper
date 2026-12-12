import { useEffect, useRef, useState } from 'react';
import type { MatchPlayersState, PlayerMatchSummary } from '../../shared/types';

function wrColor(wr: number | null): string {
  if (wr === null) return '#93a1b5';
  return wr >= 50 ? '#2ee59d' : '#ff6b7a';
}

function premadeLabel(group?: number, size?: number): string {
  if (!group || !size) return '';
  const tag = group === 1 ? 'A' : group === 2 ? 'B' : String(group);
  const sz = size === 2 ? '双排' : size === 3 ? '三排' : size === 4 ? '四黑' : '五黑';
  return `🔗 车队${tag}·${sz}`;
}

function formatTeamReport(title: string, team: PlayerMatchSummary[]): string {
  const lines = team.map((p) => {
    const shortName = p.displayName.split('#')[0];
    const squad = p.premadeGroup ? `[车队${p.premadeGroup === 1 ? 'A' : 'B'}]` : '';
    if (p.privacyHidden) return `${p.championName}(${shortName})${squad}: 战绩隐藏`;
    if (p.totalGames === 0) return `${p.championName}(${shortName})${squad}: 近期无大乱斗`;
    const st =
      p.streak >= 3 ? ` ${p.streak}连胜` : p.streak <= -3 ? ` ${Math.abs(p.streak)}连败` : '';
    return `${p.championName}(${shortName})${squad}: 大乱斗${p.winRate}% (${p.wins}胜${p.losses}负 KDA ${p.kda})${st}`;
  });
  return `【${title}】\n${lines.join('\n')}`;
}

function PlayerCard({ player }: { player: PlayerMatchSummary }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div
      className={`match-player-card ${player.isMe ? 'is-me' : ''}`}
      onClick={() => {
        if (!player.privacyHidden && player.recentGames.length > 0) {
          setExpanded((v) => !v);
        }
      }}
    >
      <div className="match-player-top">
        {player.championIcon ? (
          <img
            className="match-champ-icon"
            src={player.championIcon}
            alt={player.championName}
          />
        ) : (
          <div className="match-champ-icon placeholder">?</div>
        )}

        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="match-name-row">
            <span className="match-player-name" title={player.displayName}>
              {player.displayName}
            </span>
            {player.isMe && <span className="match-me-tag">我</span>}
            {player.premadeGroup && (
              <span className={`match-premade-pill g${player.premadeGroup}`}>
                {premadeLabel(player.premadeGroup, player.premadeSize)}
              </span>
            )}
            <span className="match-rank-pill">{player.rankText}</span>
          </div>

          {player.privacyHidden ? (
            <div style={{ fontSize: 11, color: '#8c98a8', marginTop: 2 }}>
              战绩已隐藏
            </div>
          ) : player.totalGames === 0 ? (
            <div style={{ fontSize: 11, color: '#8c98a8', marginTop: 2 }}>
              近 60 场无大乱斗记录
            </div>
          ) : (
            <div className="match-stat-row">
              <span style={{ color: wrColor(player.winRate), fontWeight: 800 }}>
                {player.winRate !== null ? `${player.winRate.toFixed(1)}%` : '-'}
              </span>
              <span style={{ color: '#cfd8e5' }}>
                近{player.totalGames}场 {player.wins}胜{player.losses}负
              </span>
              <span style={{ color: '#93a1b5' }}>KDA {player.kda.toFixed(2)}</span>
              {player.streak >= 3 && (
                <span className="match-streak win">🔥 {player.streak}连胜</span>
              )}
              {player.streak <= -3 && (
                <span className="match-streak loss">💀 {Math.abs(player.streak)}连败</span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 20-game win/loss visual strip (newest on left) */}
      {!player.privacyHidden && player.recentOutcomes.length > 0 && (
        <div className="match-outcome-strip" title="从左到右为最近 20 场胜负（绿胜/红负）">
          {player.recentOutcomes.map((win, idx) => (
            <span key={idx} className={`outcome-dot ${win ? 'w' : 'l'}`} />
          ))}
        </div>
      )}

      {/* Expandable recent 10 games detail */}
      {expanded && player.recentGames.length > 0 && (
        <div className="match-games-detail">
          {player.recentGames.slice(0, 10).map((g, idx) => (
            <div key={`${g.gameId}-${idx}`} className="match-game-row">
              <span className={`game-wl ${g.win ? 'w' : 'l'}`}>{g.win ? '胜' : '负'}</span>
              {g.championIcon && (
                <img className="game-mini-icon" src={g.championIcon} alt={g.championName} />
              )}
              <span className="game-champ-name">{g.championName || '英雄'}</span>
              <span className="game-kda">
                {g.kills}/{g.deaths}/{g.assists}
              </span>
              <span className="game-queue">{g.queueLabel}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

interface Props {
  active: boolean;
}

export function MatchHistoryView({ active }: Props) {
  const [data, setData] = useState<MatchPlayersState | null>(null);
  const [loading, setLoading] = useState(false);
  const [copiedMsg, setCopiedMsg] = useState('');

  const copyTeam = async (label: string, team: PlayerMatchSummary[]) => {
    try {
      await navigator.clipboard.writeText(formatTeamReport(label, team));
      setCopiedMsg(`已复制${label} ✓`);
      setTimeout(() => setCopiedMsg(''), 1800);
    } catch {
      setCopiedMsg('复制失败');
      setTimeout(() => setCopiedMsg(''), 1800);
    }
  };

  const load = async (force = false) => {
    setLoading(true);
    try {
      const res = await window.lolHelper.getMatchPlayers(force);
      setData(res);
    } finally {
      setLoading(false);
    }
  };

  const prevChampActiveRef = useRef<boolean | null>(null);
  const prevInGameRef = useRef<boolean | null>(null);

  useEffect(() => {
    if (active) {
      void load(false);
    }
  }, [active]);

  // Auto-sync when entering a new ChampSelect, loading screen, or live match while staying on this tab
  useEffect(() => {
    if (!active) return;

    const unsubLoading = window.lolHelper.onLoadingOverlayUpdate((st) => {
      if (st.visible && st.data) {
        setData(st.data);
      }
    });

    const unsubChamp = window.lolHelper.onChampSelectUpdate((cs) => {
      const prev = prevChampActiveRef.current;
      prevChampActiveRef.current = cs.active;
      if (cs.active && prev === false) {
        void load(false);
      }
    });

    const unsubStatus = window.lolHelper.onStatusUpdate((st) => {
      const prev = prevInGameRef.current;
      prevInGameRef.current = st.liveClientConnected;
      if (st.liveClientConnected && prev === false) {
        void load(false);
      }
    });

    return () => {
      unsubLoading();
      unsubChamp();
      unsubStatus();
    };
  }, [active]);

  if (!active) return null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontSize: 12,
          color: '#93a1b5',
        }}
      >
        <span>
          {data?.phase === 'ingame'
            ? '仅统计大乱斗近 20 场（缓存 30 分钟）'
            : data?.phase === 'champselect'
              ? '己方队友大乱斗近 20 场（缓存 30 分钟）'
              : '进入选人或对局后自动读取双方 ID'}
        </span>
        <button
          className="btn icon-btn cyan"
          disabled={loading}
          onClick={() => void load(true)}
        >
          {loading ? '查询中...' : '刷新战绩'}
        </button>
      </div>

      {data && (data.allyAvgWinRate !== null || data.enemyAvgWinRate !== null) && (
        <div className="match-team-compare">
          <span>
            我方大乱斗均胜率{' '}
            <b style={{ color: wrColor(data.allyAvgWinRate) }}>
              {data.allyAvgWinRate !== null ? `${data.allyAvgWinRate}%` : '-'}
            </b>
          </span>
          {data.enemyTeam.length > 0 && (
            <>
              <span style={{ color: '#64748b' }}>VS</span>
              <span>
                敌方均胜率{' '}
                <b style={{ color: wrColor(data.enemyAvgWinRate) }}>
                  {data.enemyAvgWinRate !== null ? `${data.enemyAvgWinRate}%` : '-'}
                </b>
              </span>
            </>
          )}
          {copiedMsg && <span style={{ color: '#0ac8b9', marginLeft: 'auto' }}>{copiedMsg}</span>}
        </div>
      )}

      {data?.error && (
        <div className="section-card" style={{ fontSize: 12, color: '#93a1b5' }}>
          {data.error}
        </div>
      )}

      {data && data.allyTeam.length > 0 && (
        <div className="section-card">
          <div className="section-title">
            <span style={{ color: '#2ee59d' }}>我方阵容 ({data.allyTeam.length})</span>
            <button
              className="btn icon-btn"
              onClick={() => void copyTeam('我方大乱斗战绩', data.allyTeam)}
            >
              📋 复制战绩
            </button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {data.allyTeam.map((p, idx) => (
              <PlayerCard key={`${p.puuid || p.displayName}-${idx}`} player={p} />
            ))}
          </div>
        </div>
      )}

      {data && data.enemyTeam.length > 0 && (
        <div className="section-card">
          <div className="section-title">
            <span style={{ color: '#ff6b7a' }}>敌方阵容 ({data.enemyTeam.length})</span>
            <button
              className="btn icon-btn"
              onClick={() => void copyTeam('敌方大乱斗战绩', data.enemyTeam)}
            >
              📋 复制战绩
            </button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {data.enemyTeam.map((p, idx) => (
              <PlayerCard key={`${p.puuid || p.displayName}-${idx}`} player={p} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
