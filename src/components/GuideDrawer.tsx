import { useEffect, useState } from 'react';
import type { ChampionDetailData, Rarity } from '../../shared/types';
import { MatchHistoryView } from './MatchHistoryView';

function tierLabel(tier: number): string {
  const map: Record<number, string> = { 0: 'S+', 1: 'S', 2: 'A', 3: 'B', 4: 'C', 5: 'D' };
  return map[tier] ?? '-';
}

interface Props {
  open: boolean;
  detail: ChampionDetailData | null;
  preferredTab?: 'guide' | 'match';
  standalone?: boolean;
  onClose: () => void;
}

export function GuideDrawer({
  open,
  detail,
  preferredTab,
  standalone = false,
  onClose,
}: Props) {
  const [subTab, setSubTab] = useState<'guide' | 'match'>('guide');
  const [rarityFilter, setRarityFilter] = useState<'all' | Rarity>('all');
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (preferredTab) {
      setSubTab(preferredTab);
    }
  }, [preferredTab, open]);

  if (!open) return null;

  const filteredAugments = (detail?.augments ?? []).filter((a) => {
    if (rarityFilter !== 'all' && a.rarity !== rarityFilter) return false;
    if (query.trim()) {
      const q = query.trim().toLowerCase();
      return a.name.toLowerCase().includes(q) || a.desc.toLowerCase().includes(q);
    }
    return true;
  });

  const panel = (
    <div
      className="guide-panel"
      style={standalone ? { width: '100%', height: '100%', maxHeight: '100vh' } : undefined}
      onClick={(e) => e.stopPropagation()}
    >
        <div className="guide-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {detail?.champion.icon && (
              <img className="champ-avatar" src={detail.champion.icon} alt={detail.champion.name} />
            )}
            <div>
              <div style={{ fontSize: 15, fontWeight: 800, color: '#f0e6d2' }}>
                {detail ? `${detail.champion.name} · 局内攻略` : '局内攻略面板'}
              </div>
              <div style={{ fontSize: 11, color: '#93a1b5' }}>
                {detail ? (
                  <>
                    OP.GG #{detail.champion.opggRank ?? '-'} · 国服胜率{' '}
                    <span
                      style={{
                        color:
                          detail.champion.cnWinRate !== undefined
                            ? detail.champion.cnWinRate >= 50
                              ? '#2ee59d'
                              : '#ff6b7a'
                            : '#93a1b5',
                        fontWeight: 700,
                      }}
                    >
                      {detail.champion.cnWinRate ? `${detail.champion.cnWinRate}%` : '-'}
                    </span>{' '}
                    · Patch {detail.patch}
                  </>
                ) : (
                  '等待识别当前英雄...'
                )}
              </div>
            </div>
          </div>
          <button className="btn icon-btn" onClick={onClose}>
            收起
          </button>
        </div>

        <div className="hub-tabs">
          <button
            className={`hub-tab ${subTab === 'guide' ? 'active' : ''}`}
            onClick={() => setSubTab('guide')}
          >
            英雄攻略
          </button>
          <button
            className={`hub-tab ${subTab === 'match' ? 'active' : ''}`}
            onClick={() => setSubTab('match')}
          >
            对局战绩 (20场)
          </button>
        </div>

        <div className="guide-body">
          {subTab === 'match' && <MatchHistoryView active={open && subTab === 'match'} />}

          {subTab === 'guide' && detail?.cnBuild && (
            <div className="section-card">
              <div className="section-title">
                <span>国服 101 推荐出装与加点</span>
                {detail.cnBuild.skillPriority.length > 0 && (
                  <span style={{ color: '#0ac8b9' }}>
                    主 {detail.cnBuild.skillPriority[0]} 副 {detail.cnBuild.skillPriority[1] ?? '-'}
                  </span>
                )}
              </div>

              {detail.cnBuild.coreItems.length > 0 && (
                <div>
                  <div style={{ fontSize: 11, color: '#93a1b5', marginBottom: 4 }}>核心成装</div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {detail.cnBuild.coreItems.map((id, idx) => {
                      const item = detail.itemsById[id];
                      return (
                        <img
                          key={`${id}-${idx}`}
                          className="item-icon"
                          src={item?.icon ?? `https://ddragon.leagueoflegends.com/cdn/${detail.patch}/img/item/${id}.png`}
                          title={item?.name ?? `装备 ${id}`}
                          alt={item?.name ?? ''}
                        />
                      );
                    })}
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                {detail.cnBuild.startingItems.length > 0 && (
                  <div>
                    <div style={{ fontSize: 11, color: '#93a1b5', marginBottom: 4 }}>出门装</div>
                    <div style={{ display: 'flex', gap: 5 }}>
                      {detail.cnBuild.startingItems.map((id, idx) => {
                        const item = detail.itemsById[id];
                        return (
                          <img
                            key={`${id}-${idx}`}
                            className="item-icon"
                            src={item?.icon ?? `https://ddragon.leagueoflegends.com/cdn/${detail.patch}/img/item/${id}.png`}
                            title={item?.name ?? `装备 ${id}`}
                            alt={item?.name ?? ''}
                          />
                        );
                      })}
                    </div>
                  </div>
                )}

                {detail.cnBuild.boots.length > 0 && (
                  <div>
                    <div style={{ fontSize: 11, color: '#93a1b5', marginBottom: 4 }}>推荐鞋</div>
                    <div style={{ display: 'flex', gap: 5 }}>
                      {detail.cnBuild.boots.map((id, idx) => {
                        const item = detail.itemsById[id];
                        return (
                          <img
                            key={`${id}-${idx}`}
                            className="item-icon"
                            src={item?.icon ?? `https://ddragon.leagueoflegends.com/cdn/${detail.patch}/img/item/${id}.png`}
                            title={item?.name ?? `装备 ${id}`}
                            alt={item?.name ?? ''}
                          />
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {detail.cnBuild.skillOrder.length > 0 && (
                <div>
                  <div style={{ fontSize: 11, color: '#93a1b5', marginBottom: 4 }}>前 6 级加点</div>
                  <div style={{ display: 'flex', gap: 5 }}>
                    {detail.cnBuild.skillOrder.slice(0, 6).map((sk, idx) => (
                      <span key={idx} className="skill-chip">
                        {sk}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {subTab === 'guide' && (
          <div className="section-card" style={{ flex: 1 }}>
            <div className="section-title">
              <span>完整海克斯强化榜单 ({filteredAugments.length})</span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="pill-filters">
                {(
                  [
                    ['all', '全部'],
                    [8, '棱彩'],
                    [4, '黄金'],
                    [1, '白银'],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={String(val)}
                    className={`pill-btn ${rarityFilter === val ? 'active' : ''}`}
                    onClick={() => setRarityFilter(val)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <input
                className="search-input"
                placeholder="搜索海克斯名称或效果..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
              {filteredAugments.slice(0, 60).map((aug) => (
                <div key={aug.id} className="aug-list-row" title={aug.desc}>
                  {aug.smallIcon && (
                    <img className="aug-icon-sm" src={aug.smallIcon} alt={aug.name} />
                  )}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: 12,
                        fontWeight: 700,
                        color: '#f0e6d2',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      <span className={`rarity-dot rarity-${aug.rarity}`} />
                      {aug.name}
                    </div>
                    <div style={{ fontSize: 11, color: '#93a1b5' }}>
                      同品质 #{aug.rarityRank} · 表现 {aug.performance.toFixed(1)} · 选率{' '}
                      {aug.popular.toFixed(1)}%
                    </div>
                  </div>
                  <span className={`tier-badge tier-${aug.tier}`}>{tierLabel(aug.tier)}</span>
                </div>
              ))}
            </div>
          </div>
          )}
      </div>
    </div>
  );

  if (standalone) return panel;
  return (
    <div className="guide-backdrop" onClick={onClose}>
      {panel}
    </div>
  );
}
