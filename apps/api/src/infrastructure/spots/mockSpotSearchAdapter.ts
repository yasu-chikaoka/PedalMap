import { Coordinate } from '../../domain/shared/coordinate.js';
import { SpotCandidate, SpotCategory } from '../../domain/spot/spot.js';
import {
  ISpotSearchPort,
  SpotSearchQuery,
} from '../../domain/spot/spotPorts.js';

const MOCK_TEMPLATES: Record<
  SpotCategory,
  Array<{ name: string; rating: number; reviews: number }>
> = {
  cafe: [
    { name: 'サイクルスタンド併設 焙煎カフェ', rating: 4.6, reviews: 148 },
    { name: '木漏れ日ベーカリー＆コーヒー', rating: 4.4, reviews: 92 },
    { name: 'リバーサイド コーヒースタンド', rating: 4.5, reviews: 210 },
  ],
  restaurant: [
    { name: '手打ちそば処 峠茶屋', rating: 4.5, reviews: 185 },
    { name: '地元野菜のサイクリスト食堂', rating: 4.3, reviews: 76 },
    { name: '石窯ピザ＆パスタ サイクルテラス', rating: 4.7, reviews: 260 },
  ],
  convenience_store: [
    { name: 'サイクルエイド コンビニ補給所', rating: 4.1, reviews: 45 },
    { name: '駅前マート（イートインあり）', rating: 4.0, reviews: 62 },
  ],
  scenic: [
    { name: '見晴らし展望テラス', rating: 4.8, reviews: 315 },
    { name: '川沿いサイクルパーク休憩所', rating: 4.5, reviews: 120 },
  ],
};

/**
 * Deterministic mock spot adapter used by default during development and testing.
 * Generates realistic stops anchored along the provided route without calling external APIs.
 */
export class MockSpotSearchAdapter implements ISpotSearchPort {
  public readonly providerName = 'mock' as const;

  async searchAlongRoute(query: SpotSearchQuery): Promise<SpotCandidate[]> {
    const path = query.polyline5.decode();
    if (path.length === 0 || query.categories.length === 0) {
      return [];
    }

    const candidates: SpotCandidate[] = [];
    const anchorFractions = [0.22, 0.42, 0.58, 0.74, 0.88];

    anchorFractions.forEach((fraction, slotIndex) => {
      const pathIdx = Math.min(
        path.length - 1,
        Math.floor(fraction * (path.length - 1)),
      );
      const anchor = path[pathIdx]!;

      query.categories.forEach((category, catIndex) => {
        const templates = MOCK_TEMPLATES[category];
        const template = templates[(slotIndex + catIndex) % templates.length]!;
        const angle = (slotIndex * 1.7 + catIndex * 2.1) % (2 * Math.PI);
        const offsetKm = 0.08 + ((slotIndex + catIndex) % 4) * 0.09; // 80m - 350m detour
        const location = anchor.offsetByKm(
          Math.cos(angle) * offsetKm,
          Math.sin(angle) * offsetKm,
        );

        candidates.push({
          id: `mock_${category}_${slotIndex}_${catIndex}`,
          name: `${template.name} #${slotIndex + 1}`,
          category,
          rating: template.rating,
          userRatingCount: template.reviews,
          location: Coordinate.create(
            Number(location.lat.toFixed(6)),
            Number(location.lon.toFixed(6)),
          ),
          openNow: (slotIndex + catIndex) % 5 !== 4,
          googleMapsUri: `https://www.google.com/maps/search/?api=1&query=${location.lat.toFixed(6)},${location.lon.toFixed(6)}`,
        });
      });
    });

    return candidates.slice(0, Math.max(query.maxResults, 12));
  }
}
