import { describe, expect, it } from 'vitest';
import { Coordinate } from '../../src/domain/shared/coordinate.js';
import { SpotCandidate } from '../../src/domain/spot/spot.js';
import { SpotRecommendationPolicy } from '../../src/domain/spot/spotRecommendationPolicy.js';

describe('Spot Discovery Domain Layer', () => {
  const policy = new SpotRecommendationPolicy();
  const start = Coordinate.create(35.17, 136.88);
  const routePath = Array.from({ length: 21 }, (_, i) =>
    start.offsetByKm(i * 1.0, 0),
  ); // 20km eastbound

  it('filters out spots exceeding maxDetourMeters and distributes stops along route', () => {
    const candidates: SpotCandidate[] = [
      // Clustered near start (2km)
      {
        id: 'early_1',
        name: 'Early Cafe 1',
        category: 'cafe',
        rating: 4.8,
        userRatingCount: 200,
        location: start.offsetByKm(2, 0.1),
        openNow: true,
      },
      {
        id: 'early_2',
        name: 'Early Cafe 2',
        category: 'cafe',
        rating: 4.7,
        userRatingCount: 150,
        location: start.offsetByKm(2.5, 0.1),
        openNow: true,
      },
      // Mid-ride (10km)
      {
        id: 'mid_1',
        name: 'Mid Rest Cafe',
        category: 'restaurant',
        rating: 4.5,
        userRatingCount: 100,
        location: start.offsetByKm(10, 0.15),
        openNow: true,
      },
      // Late-ride (17km)
      {
        id: 'late_1',
        name: 'Late Scenic Spot',
        category: 'scenic',
        rating: 4.4,
        userRatingCount: 80,
        location: start.offsetByKm(17, 0.2),
        openNow: true,
      },
      // Too far off-route (3km detour)
      {
        id: 'too_far',
        name: 'Far Away Place',
        category: 'cafe',
        rating: 5.0,
        userRatingCount: 500,
        location: start.offsetByKm(10, 3.0),
        openNow: true,
      },
    ];

    const selected = policy.selectBestSpots(routePath, candidates, {
      maxResults: 3,
      maxDetourMeters: 1000,
    });

    const ids = selected.map((s) => s.id);
    expect(ids).not.toContain('too_far');
    expect(ids).toEqual(['early_1', 'mid_1', 'late_1']);
    // Output must be sorted chronologically along the route
    expect(selected[0]!.distanceFromStartM).toBeLessThan(
      selected[1]!.distanceFromStartM,
    );
    expect(selected[1]!.distanceFromStartM).toBeLessThan(
      selected[2]!.distanceFromStartM,
    );
  });

  it('projects spots onto route line segments rather than vertices only', () => {
    // Straight 4km route with only 2 vertices (0km and 4km)
    const sparseRoute = [start, start.offsetByKm(4.0, 0)];
    const midSegmentSpot: SpotCandidate = {
      id: 'mid_seg_cafe',
      name: 'Mid-segment Cafe',
      category: 'cafe',
      rating: 4.7,
      userRatingCount: 120,
      // 2km along the segment, 120m north of the road (~2km away from both vertices!)
      location: start.offsetByKm(2.0, 0.12),
      openNow: true,
    };

    const selected = policy.selectBestSpots(sparseRoute, [midSegmentSpot], {
      maxResults: 5,
      maxDetourMeters: 500,
    });

    expect(selected).toHaveLength(1);
    expect(selected[0]!.detourDistanceM).toBeLessThan(200);
    expect(selected[0]!.distanceFromStartM).toBeGreaterThan(1800);
    expect(selected[0]!.distanceFromStartM).toBeLessThan(2200);
  });
});
