import type {
  AugmentView,
  EvaluatedAugmentCard,
  NormalizedBox,
  Rarity,
  RecommendationBadge,
} from '../../shared/types';

export function rarityLabel(rarity: Rarity): string {
  if (rarity === 8) return '棱彩';
  if (rarity === 4) return '黄金';
  return '白银';
}

export function tierLabel(tier: number): string {
  const map: Record<number, string> = { 0: 'S+', 1: 'S', 2: 'A', 3: 'B', 4: 'C', 5: 'D' };
  return map[tier] ?? '-';
}

function rarityWeight(rarity: Rarity): number {
  if (rarity === 8) return 26; // 棱彩跨品质基础优势（约 1.5~2 个梯队）
  if (rarity === 4) return 13; // 黄金跨品质基础优势（约 1 个梯队）
  return 0;
}

/**
 * Compute a composite recommendation score for comparing 3-4 offered augments.
 * Includes rarity weighting so cross-rarity rerolls (e.g. Gold -> Prismatic) are fairly compared,
 * while remaining completely neutral when all offered cards share the same rarity.
 */
function compositeScore(a: AugmentView): number {
  const tierBonus = Math.max(0, 6 - a.tier) * 14;
  const perfBonus = a.performance;
  const popBonus = Math.min(a.popular, 15) * 0.6;
  const cnBonus = a.cnGrade === 'S' || a.cnGrade === 'S+' ? 6 : a.cnGrade === 'A' ? 3 : 0;
  return tierBonus + perfBonus + popBonus + cnBonus + rarityWeight(a.rarity);
}

export interface RawDetectedSlot {
  slotIndex: number;
  overlayBox?: NormalizedBox;
  augment: AugmentView | null;
  matchedBy: 'icon' | 'ocr' | 'demo' | 'none';
  confidence: number;
}

export function evaluateAugmentTriple(
  championName: string,
  slots: RawDetectedSlot[],
): EvaluatedAugmentCard[] {
  const valid = slots
    .filter((s): s is RawDetectedSlot & { augment: AugmentView } => s.augment !== null)
    .map((s) => ({ slot: s, score: compositeScore(s.augment) }))
    .sort((a, b) => b.score - a.score);

  const bestSlotIndex = valid[0]?.slot.slotIndex ?? -1;
  const bestAug = valid[0]?.slot.augment ?? null;
  const secondAug = valid[1]?.slot.augment ?? null;
  const rarities = new Set(valid.map((v) => v.slot.augment.rarity));
  const hasMixedRarity = rarities.size > 1;
  const maxRarity = valid.reduce((m, v) => Math.max(m, v.slot.augment.rarity), 1);

  return slots.map((slot) => {
    const aug = slot.augment;
    if (!aug) {
      return {
        slotIndex: slot.slotIndex,
        overlayBox: slot.overlayBox,
        augment: null,
        matchedBy: slot.matchedBy,
        confidence: slot.confidence,
        isBestPick: false,
        badge: 'normal',
        badgeLabel: '未识别',
        reason: '未匹配到该海克斯强化',
        subMetrics: '',
      };
    }

    const isBest = slot.slotIndex === bestSlotIndex;
    const rName = rarityLabel(aug.rarity);
    const tName = tierLabel(aug.tier);
    const perfDiff =
      isBest && secondAug ? Number((aug.performance - secondAug.performance).toFixed(1)) : 0;

    let badge: RecommendationBadge = 'normal';
    let badgeLabel = `${tName} 可选`;
    const reasons: string[] = [];

    if (isBest) {
      badge = 'best';
      badgeLabel = aug.tier <= 1 || (hasMixedRarity && aug.rarity === 8 && aug.tier <= 2)
        ? '🏆 最优必拿'
        : '🏆 本轮最优';
      if (hasMixedRarity && aug.rarity === maxRarity) {
        reasons.push(`✨ 跨品质优势 · ${rName}第 ${aug.rarityRank}/${aug.rarityTotal}`);
      } else if (hasMixedRarity && aug.rarity < maxRarity) {
        reasons.push(`${rName}${tName}适配度胜过低阶高品`);
      } else if (aug.rarityRank <= 5) {
        reasons.push(`${championName}${rName}第 ${aug.rarityRank}/${aug.rarityTotal}`);
      } else {
        reasons.push(`${rName}梯队第 ${aug.rarityRank}`);
      }
      if (!hasMixedRarity && perfDiff >= 3) {
        reasons.push(`表现分领先次选 +${perfDiff}`);
      } else if (aug.popular >= 4) {
        reasons.push('高人气稳妥首推');
      } else if (aug.performance >= 60) {
        reasons.push('综合表现本轮最高');
      }
    } else if (aug.tier <= 1 && aug.popular < 2.2) {
      badge = 'niche';
      badgeLabel = '💡 冷门黑科技';
      reasons.push(`选率仅 ${aug.popular.toFixed(1)}% 但${tName}高表现`);
    } else if (aug.tier <= 1) {
      badge = 'strong';
      badgeLabel = '⭐ 强力备选';
      reasons.push(`${championName}${rName}第 ${aug.rarityRank}，表现稳定`);
    } else if (aug.tier >= 4) {
      badge = 'avoid';
      badgeLabel = '⚠️ 谨慎选择';
      if (bestAug && bestAug.performance - aug.performance >= 5) {
        reasons.push(
          `梯队偏低，表现分落后最优 ${(bestAug.performance - aug.performance).toFixed(1)}`,
        );
      } else {
        reasons.push(`${championName}适配度偏低（${rName}第 ${aug.rarityRank}）`);
      }
    } else {
      badge = 'normal';
      badgeLabel = `${tName} 过渡可选`;
      reasons.push(`${rName}第 ${aug.rarityRank}/${aug.rarityTotal}，中规中矩`);
    }

    if (aug.cnGrade && ['S+', 'S', 'T0', 'T1'].includes(aug.cnGrade.toUpperCase())) {
      reasons.push(`国服 ${aug.cnGrade}`);
    }

    const subMetrics = `表现 ${aug.performance.toFixed(1)} · 选率 ${aug.popular.toFixed(1)}% · ${rName}#${aug.rarityRank}`;

    return {
      slotIndex: slot.slotIndex,
      overlayBox: slot.overlayBox,
      augment: aug,
      matchedBy: slot.matchedBy,
      confidence: slot.confidence,
      isBestPick: isBest,
      badge,
      badgeLabel,
      reason: reasons.join(' · '),
      subMetrics,
    };
  });
}
