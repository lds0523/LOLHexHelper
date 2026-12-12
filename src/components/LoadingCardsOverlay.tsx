import type { LoadingOverlayState, PlayerMatchSummary } from '../../shared/types';

const CARD_CENTERS_X = [16.6, 33.3, 50.0, 66.7, 83.4];

function wrColor(wr: number | null): string {
  if (wr === null) return '#9aa6b8';
  return wr >= 50 ? '#2ee59d' : '#ff6b7a';
}

function premadeShort(group?: number, size?: number): string {
  if (!group || !size) return '';
  const tag = group === 1 ? 'A' : group === 2 ? 'B' : String(group);
  const sz = size === 2 ? '双排' : size === 3 ? '三排' : size === 4 ? '四黑' : '五黑';
  return `🔗 车队${tag}·${sz}`;
}

function LoadingCardBadge({
  player,
  leftPct,
  topPct,
}: {
  player: PlayerMatchSummary;
  leftPct: number;
  topPct: number;
}) {
  return (
    <div
      className={`loading-card-badge ${player.isMe ? 'is-me' : ''} ${
        player.premadeGroup ? `premade-g${player.premadeGroup}` : ''
      }`}
      style={{
        left: `${leftPct}%`,
        top: `${topPct}%`,
      }}
    >
      <div className="loading-badge-row1">
        {player.privacyHidden ? (
          <span style={{ color: '#9aa6b8', fontSize: 11 }}>战绩已隐藏</span>
        ) : player.totalGames === 0 ? (
          <span style={{ color: '#9aa6b8', fontSize: 11 }}>近期无大乱斗</span>
        ) : (
          <>
            <span className="loading-wr" style={{ color: wrColor(player.winRate) }}>
              {player.winRate !== null ? `${player.winRate.toFixed(1)}%` : '-'}
            </span>
            <span className="loading-wl">
              {player.wins}胜{player.losses}负
            </span>
          </>
        )}
        <span className="loading-rank">{player.rankText}</span>
      </div>

      {!player.privacyHidden && player.totalGames > 0 && (
        <div className="loading-badge-row2">
          <span>KDA {player.kda.toFixed(1)}</span>
          {player.streak >= 3 && (
            <span className="match-streak win">🔥 {player.streak}连胜</span>
          )}
          {player.streak <= -3 && (
            <span className="match-streak loss">💀 {Math.abs(player.streak)}连败</span>
          )}
          {player.premadeGroup && (
            <span className={`match-premade-pill g${player.premadeGroup}`}>
              {premadeShort(player.premadeGroup, player.premadeSize)}
            </span>
          )}
        </div>
      )}

      {!player.privacyHidden && player.recentOutcomes.length > 0 && (
        <div className="match-outcome-strip" style={{ marginTop: 2 }}>
          {player.recentOutcomes.map((win, idx) => (
            <span key={idx} className={`outcome-dot ${win ? 'w' : 'l'}`} />
          ))}
        </div>
      )}
    </div>
  );
}

interface Props {
  state: LoadingOverlayState;
}

export function LoadingCardsOverlay({ state }: Props) {
  if (!state.visible || !state.data) return null;

  const { topRowTeam, bottomRowTeam } = state.data;

  return (
    <>
      {topRowTeam.slice(0, 5).map((player, idx) => (
        <LoadingCardBadge
          key={`top-${player.puuid || idx}`}
          player={player}
          leftPct={CARD_CENTERS_X[idx] ?? 50}
          topPct={31.8}
        />
      ))}

      {bottomRowTeam.slice(0, 5).map((player, idx) => (
        <LoadingCardBadge
          key={`bot-${player.puuid || idx}`}
          player={player}
          leftPct={CARD_CENTERS_X[idx] ?? 50}
          topPct={79.8}
        />
      ))}
    </>
  );
}
