import { act, renderHook, waitFor } from '@testing-library/react';
import { useRoute } from '@/hooks/useRoute';
import type { IRouteApiClient } from '@/lib/api/routeApiClient';

describe('useRoute hook (progressive loading & cancellation)', () => {
  const baseProps = {
    startPoint: { lat: 35.170915, lng: 136.881537 },
    endPoint: { lat: 35.181446, lng: 136.906398 },
    waypoints: [],
    targetDistance: 30,
    targetElevation: 200,
    targetCyclewayRatio: 50,
    bikeType: 'road' as const,
    hillMode: 'balanced' as const,
    roadPreference: 'cycleway' as const,
    isLoop: false,
    spotCategories: ['cafe' as const],
  };

  it('renders route immediately and then progressively updates elevation & spots', async () => {
    const mockClient: IRouteApiClient = {
      generateRoute: jest.fn().mockResolvedValue({
        route_id: 'rt_1',
        summary: {
          total_distance_m: 31000,
          estimated_moving_time_s: 4500,
          total_elevation_gain_m: 180,
          total_elevation_loss_m: 175,
          max_elevation_m: 120,
          min_elevation_m: 10,
          elevation_source: 'valhalla',
        },
        geometry: '_p~iF~ps|U_ulLnnqC',
        elevation_profile: [
          { distance_m: 0, elevation_m: 10, grade_pct: 0 },
          { distance_m: 31000, elevation_m: 120, grade_pct: 2.1 },
        ],
        alternatives: [],
      }),
      fetchElevationProfile: jest.fn().mockResolvedValue({
        source: 'gsi_dem5a',
        summary: {
          total_elevation_gain_m: 215,
          total_elevation_loss_m: 210,
          max_elevation_m: 130,
          min_elevation_m: 12,
        },
        profile: [
          { distance_m: 0, elevation_m: 12, grade_pct: 0 },
          { distance_m: 31000, elevation_m: 130, grade_pct: 2.5 },
        ],
      }),
      fetchSpotsAlongRoute: jest.fn().mockResolvedValue({
        provider: 'mock',
        stops: [
          {
            id: 'mock_cafe_1',
            name: 'サイクルカフェ #1',
            category: 'cafe',
            rating: 4.6,
            user_rating_count: 100,
            location: { lat: 35.175, lon: 136.892 },
            distance_from_start_m: 15000,
            detour_distance_m: 120,
            open_now: true,
          },
        ],
      }),
    };

    const { result } = renderHook(() =>
      useRoute({ ...baseProps, apiClient: mockClient }),
    );

    await act(async () => {
      await result.current.generateRoute();
    });

    await waitFor(() => {
      expect(result.current.routeData?.summary.elevation_source).toBe(
        'gsi_dem5a',
      );
      expect(result.current.routeData?.summary.total_elevation_gain_m).toBe(
        215,
      );
      expect(result.current.routeData?.stops).toHaveLength(1);
      expect(result.current.routeData?.spotProvider).toBe('mock');
    });
  });

  it('keeps route visible even if elevation or spots enrichment fails', async () => {
    const mockClient: IRouteApiClient = {
      generateRoute: jest.fn().mockResolvedValue({
        route_id: 'rt_2',
        summary: {
          total_distance_m: 18000,
          estimated_moving_time_s: 2600,
          total_elevation_gain_m: 95,
          total_elevation_loss_m: 90,
          max_elevation_m: 80,
          min_elevation_m: 15,
          elevation_source: 'valhalla',
        },
        geometry: '_p~iF~ps|U_ulLnnqC',
        elevation_profile: [],
        alternatives: [],
      }),
      fetchElevationProfile: jest
        .fn()
        .mockRejectedValue(new Error('GSI timeout')),
      fetchSpotsAlongRoute: jest
        .fn()
        .mockRejectedValue(new Error('Spots failed')),
    };

    const { result } = renderHook(() =>
      useRoute({ ...baseProps, apiClient: mockClient }),
    );

    await act(async () => {
      await result.current.generateRoute();
    });

    expect(result.current.error).toBeNull();
    expect(result.current.routeData?.summary.total_distance_m).toBe(18000);
    expect(result.current.routeData?.summary.elevation_source).toBe('valhalla');
    expect(result.current.elevationLoading).toBe(false);
    expect(result.current.spotsLoading).toBe(false);
    expect(result.current.elevationError).toBeTruthy();
    expect(result.current.spotsError).toBeTruthy();
  });

  it('filters unconfirmed waypoints, snapshots cycleway target, and switches to alternative routes', async () => {
    const generateRouteMock = jest.fn().mockResolvedValue({
      route_id: 'rt_3',
      summary: {
        total_distance_m: 30000,
        estimated_moving_time_s: 4200,
        total_elevation_gain_m: 200,
        total_elevation_loss_m: 200,
        max_elevation_m: 150,
        min_elevation_m: 10,
        elevation_source: 'valhalla',
        safety_score: 88,
      },
      geometry: '_p~iF~ps|U_ulLnnqC',
      elevation_profile: [],
      alternatives: [
        {
          summary: {
            total_distance_m: 32500,
            estimated_moving_time_s: 4600,
            total_elevation_gain_m: 140,
            total_elevation_loss_m: 140,
            max_elevation_m: 100,
            min_elevation_m: 10,
            elevation_source: 'valhalla',
          },
          geometry: '_p~iF~ps|U_mqNvxq`@',
        },
      ],
    });
    const mockClient: IRouteApiClient = {
      generateRoute: generateRouteMock,
      fetchElevationProfile: jest.fn().mockResolvedValue({
        source: 'gsi_dem5a',
        summary: {
          total_elevation_gain_m: 145,
          total_elevation_loss_m: 145,
          max_elevation_m: 102,
          min_elevation_m: 10,
        },
        profile: [],
      }),
      fetchSpotsAlongRoute: jest.fn().mockResolvedValue({
        provider: 'mock',
        stops: [],
      }),
    };

    const { result, rerender } = renderHook(
      (props) => useRoute({ ...props, apiClient: mockClient }),
      {
        initialProps: {
          ...baseProps,
          waypoints: [
            {
              id: 'wp_unconfirmed',
              name: '',
              location: { lat: 35.17, lng: 136.88 },
              isConfirmed: false,
            },
            {
              id: 'wp_confirmed',
              name: '栄駅',
              location: { lat: 35.17, lng: 136.908 },
              isConfirmed: true,
            },
          ],
        },
      },
    );

    const initialGenerateFn = result.current.generateRoute;

    await act(async () => {
      await result.current.generateRoute();
    });

    // Unconfirmed placeholder waypoint was excluded
    expect(generateRouteMock).toHaveBeenCalledWith(
      expect.objectContaining({
        waypoints: [{ lat: 35.17, lon: 136.908 }],
      }),
      expect.anything(),
    );
    expect(result.current.routeData?.requestedTargetCyclewayRatio).toBe(50);
    expect(result.current.routeData?.alternatives).toHaveLength(1);

    // Changing slider does not change generateRoute identity or stored snapshot
    rerender({ ...baseProps, targetCyclewayRatio: 90, waypoints: [] });
    expect(result.current.generateRoute).toBe(initialGenerateFn);
    expect(result.current.routeData?.requestedTargetCyclewayRatio).toBe(50);

    // Selecting alternative swaps active geometry and re-enriches
    await act(async () => {
      await result.current.selectAlternative(0);
    });
    expect(result.current.routeData?.geometry).toBe('_p~iF~ps|U_mqNvxq`@');
    expect(result.current.routeData?.summary.total_distance_m).toBe(32500);
  });
});
