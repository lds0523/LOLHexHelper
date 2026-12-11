import type { ChampionSummary, ChampSelectState } from '../../shared/types';

function tierLabel(tier?: number): string {
  if (tier === undefined) return '-';
  const map: Record<number, string> = { 0: 'S+', 1: 'S', 2: 'A', 3: 'B', 4: 'C', 5: 'D' };
  return map[tier] ?? '-';
}

function tierColor(tier?: number): string {
  if (tier === 0) return '#ff645a';
  if (tier === 1) return '#f4c553';
  if (tier === 2) return '#42e8dc';
  if (tier === 3) return '#9ec5ff';
  return '#9aa6b8';
}

function winRateColor(wr?: number): string {
  if (wr === undefined) return '#9aa6b8';
  return wr >= 50 ? '#2ee59d' : '#ff6b7a';
}

function pickBestWinRateId(list: ChampionSummary[]): number | null {
  if (list.length === 0) return null;
  let best = list[0];
  for (const item of list) {
    const wa = item.cnWinRate ?? -1;
    const wb = best.cnWinRate ?? -1;
    if (wa > wb || (wa === wb && (item.opggRank ?? 999) < (best.opggRank ?? 999))) {
      best = item;
    }
  }
  return best.championId;
}

interface Props {
  state: ChampSelectState;
}

export function ChampClientOverlay({ state }: Props) {
  if (!state.active) return null;

  const bench = state.benchOrdered ?? [];
  const cards = state.cardsOrdered ?? [];
  const showCards = !state.myChampionId && cards.length > 0;
  // Compare ALL available champions together: locked-in hero + center cards + bench
  const allPool: ChampionSummary[] = [
    ...(state.myChampion ? [state.myChampion] : []),
    ...cards,
    ...bench,
  ];
  const globalBestId = pickBestWinRateId(allPool);
  const topAugments = state.selectedPreview?.augments.slice(0, 3) ?? [];
  const coreItems = state.selectedPreview?.cnBuild?.coreItems ?? [];
  const itemsById = state.selectedPreview?.itemsById ?? {};
  const patch = state.selectedPreview?.patch ?? '';

  // 2-card vs 3-card horizontal centers inside the 16:9 League Client window
  const cardCenters =
    cards.length === 2
      ? [41.5, 58.5]
      : cards.length === 3
        ? [33.0, 50.0, 67.0]
        : cards.map((_, i) => 25 + i * 16.5);

  return (
    <div className="champ-client-overlay">
      {/* 1. Top Bench Bar: T-tier & Win Rate directly under each bench champion slot */}
      {bench.slice(0, 10).map((champ, idx) => {
        const isGlobalBest = champ.championId === globalBestId;
        return (
          <div
            key={`${champ.championId}-${idx}`}
            className={`bench-slot-pill ${isGlobalBest ? 'is-global-best' : ''}`}
            style={{
              left: `${(0.294 + idx * 0.0454) * 100}%`,
              top: '8.5%',
            }}
          >
            {isGlobalBest && <span className="bench-best-tag">👑 最高</span>}
            <span
              className="bench-pill-tier"
              style={{ color: tierColor(champ.opggTier) }}
            >
              {tierLabel(champ.opggTier)}
            </span>
            {champ.cnWinRate !== undefined && (
              <span
                className="bench-pill-wr"
                style={{ color: winRateColor(champ.cnWinRate) }}
              >
                {champ.cnWinRate.toFixed(1)}%
              </span>
            )}
          </div>
        );
      })}

      {/* 2. Center 2~3 Hero Cards: T-tier & Win Rate right below each hero card */}
      {showCards &&
        cards.map((champ, idx) => {
          const isBest = champ.championId === globalBestId;
          return (
            <div
              key={`${champ.championId}-${idx}`}
              className={`hero-card-badge ${isBest ? 'is-best' : ''}`}
              style={{
                left: `${cardCenters[idx] ?? 50}%`,
                top: '67.6%',
              }}
            >
              <div className="hero-card-badge-row">
                <span className={`tier-badge tier-${champ.opggTier ?? 5}`}>
                  {tierLabel(champ.opggTier)}
                </span>
                <span className="hero-card-wr">
                  胜率{' '}
                  <b style={{ color: winRateColor(champ.cnWinRate) }}>
                    {champ.cnWinRate !== undefined ? `${champ.cnWinRate.toFixed(1)}%` : '-'}
                  </b>
                </span>
                {isBest && (
                  <span className="aug-badge-pill best" style={{ fontSize: 10, padding: '1px 6px' }}>
                    👑 最高胜率
                  </span>
                )}
              </div>
            </div>
          );
        })}

      {/* 3. Locked-in Champion Circle HUD (Left: Tier + WinRate, Right: Top 3 Augments) */}
      {!showCards && state.myChampion && (
        <>
          <div
            className={`client-hero-stats ${
              state.myChampion.championId === globalBestId ? 'is-global-best' : ''
            }`}
          >
            <div className="client-hero-name">
              当前英雄：{state.myChampion.name}
              {state.myChampion.championId === globalBestId && (
                <span
                  className="aug-badge-pill best"
                  style={{ fontSize: 10, padding: '1px 6px', marginLeft: 6 }}
                >
                  👑 全场最高
                </span>
              )}
            </div>
            <div className="client-hero-line">
              层级：
              <b style={{ color: tierColor(state.myChampion.opggTier), marginRight: 8 }}>
                {tierLabel(state.myChampion.opggTier)}
              </b>
              胜率：
              <b style={{ color: winRateColor(state.myChampion.cnWinRate) }}>
                {state.myChampion.cnWinRate !== undefined
                  ? `${state.myChampion.cnWinRate.toFixed(2)}%`
                  : '-'}
              </b>
            </div>
          </div>

          {(coreItems.length > 0 || topAugments.length > 0) && (
            <div className="client-hero-augments">
              {coreItems.length > 0 && (
                <div className="client-build-block">
                  <div className="client-aug-title">推荐出装</div>
                  <div className="client-build-icons">
                    {coreItems.slice(0, 6).map((id, idx) => {
                      const item = itemsById[id];
                      const src =
                        item?.icon ??
                        (patch
                          ? `https://ddragon.leagueoflegends.com/cdn/${patch}/img/item/${id}.png`
                          : '');
                      if (!src) return null;
                      return (
                        <img
                          key={`${id}-${idx}`}
                          className="client-item-icon"
                          src={src}
                          alt={item?.name ?? ''}
                        />
                      );
                    })}
                  </div>
                </div>
              )}

              {topAugments.length > 0 && (
                <>
                  <div className="client-aug-title">高表现海克斯推荐</div>
                  {topAugments.map((aug) => (
                    <div key={aug.id} className="client-aug-item">
                      <span className="client-aug-name">{aug.name}</span>
                      {aug.smallIcon && (
                        <img className="client-aug-icon" src={aug.smallIcon} alt={aug.name} />
                      )}
                    </div>
                  ))}
                </>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
