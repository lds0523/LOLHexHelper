import type { AugmentOverlayState } from '../../shared/types';

function tierLabel(tier: number): string {
  const map: Record<number, string> = { 0: 'S+', 1: 'S', 2: 'A', 3: 'B', 4: 'C', 5: 'D' };
  return map[tier] ?? '-';
}

interface Props {
  state: AugmentOverlayState;
}

export function AugmentOverlay({ state }: Props) {
  if (!state.visible) return null;

  if (state.scanning) {
    return (
      <div className="overlay-scanning-toast">
        <span className="scan-pulse-dot" />
        <span>正在识别海克斯强化...</span>
      </div>
    );
  }

  if (state.cards.length === 0) return null;

  return (
    <>
      {state.source === 'demo' && (
        <div className="overlay-demo-banner">
          演示模式 · {state.champion?.name ?? ''} 海克斯三选一实时覆盖效果（按 F8 关闭）
        </div>
      )}

      {state.cards.map((card) => {
        const anchor =
          card.overlayBox ??
          state.calibration.overlayAnchors[card.slotIndex] ??
          state.calibration.overlayAnchors[0];
        const style: React.CSSProperties = {
          left: `${anchor.x * 100}%`,
          // Anchor by bottom edge so the rating card always sits snugly right above the Hextech card top border
          bottom: `${(1 - (anchor.y + anchor.h)) * 100}%`,
          width: `${anchor.w * 100}%`,
        };

        const cls = [
          'augment-card-overlay',
          card.isBestPick ? 'is-best' : '',
          card.badge === 'niche' ? 'is-niche' : '',
          card.badge === 'avoid' ? 'is-avoid' : '',
        ]
          .filter(Boolean)
          .join(' ');

        return (
          <div key={card.slotIndex} className={cls} style={style}>
            <div className="aug-header">
              <span className={`aug-badge-pill ${card.badge}`}>{card.badgeLabel}</span>
              <div className="aug-header-right">
                {card.augment && (
                  <span className="aug-name-inline">{card.augment.name}</span>
                )}
                {card.augment && (
                  <span className={`tier-badge tier-${card.augment.tier}`}>
                    {tierLabel(card.augment.tier)}
                  </span>
                )}
              </div>
            </div>

            <div className="aug-reason">{card.reason}</div>

            {card.subMetrics && (
              <div className="aug-metrics">
                <span>{card.subMetrics}</span>
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}
