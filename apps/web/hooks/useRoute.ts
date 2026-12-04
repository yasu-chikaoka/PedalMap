import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { UI_TEXT } from '@/config/constants';
import {
  defaultRouteApiClient,
  type IRouteApiClient,
} from '@/lib/api/routeApiClient';
import type {
  BikeType,
  HillMode,
  HillPreference,
  Location,
  RoadPreference,
  RouteViewModel,
  SpotCategory,
  Waypoint,
} from '@/types';

export interface UseRouteProps {
  startPoint: Location;
  endPoint: Location;
  waypoints: Waypoint[];
  targetDistance: number;
  targetElevation: number;
  targetCyclewayRatio: number;
  bikeType: BikeType;
  hillMode: HillMode;
  roadPreference: RoadPreference;
  isLoop: boolean;
  spotCategories: SpotCategory[];
  apiClient?: IRouteApiClient;
}

export interface UseRouteReturn {
  routeData: RouteViewModel | null;
  loading: boolean;
  elevationLoading: boolean;
  spotsLoading: boolean;
  error: string | null;
  generateRoute: (overridingWaypoints?: Waypoint[]) => Promise<void>;
  cancelSearch: () => void;
  resetRoute: () => void;
}

export const useRoute = ({
  startPoint,
  endPoint,
  waypoints,
  targetDistance,
  targetElevation,
  targetCyclewayRatio,
  bikeType,
  hillMode,
  roadPreference,
  isLoop,
  spotCategories,
  apiClient = defaultRouteApiClient,
}: UseRouteProps): UseRouteReturn => {
  const [routeData, setRouteData] = useState<RouteViewModel | null>(null);
  const [loading, setLoading] = useState(false);
  const [elevationLoading, setElevationLoading] = useState(false);
  const [spotsLoading, setSpotsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);

  const cancelSearch = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setLoading(false);
    setElevationLoading(false);
    setSpotsLoading(false);
  }, []);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const resetRoute = useCallback(() => {
    cancelSearch();
    setRouteData(null);
    setError(null);
  }, [cancelSearch]);

  const generateRoute = useCallback(
    async (overridingWaypoints?: Waypoint[]) => {
      // Cancel any in-flight search to prevent stale overwrites
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      setLoading(true);
      setElevationLoading(false);
      setSpotsLoading(false);
      setError(null);

      const toastId = toast.loading(UI_TEXT.BUTTONS.SEARCHING);
      const currentWaypoints = Array.isArray(overridingWaypoints)
        ? overridingWaypoints
        : waypoints;

      try {
        const isCustomElevation = hillMode === 'custom';
        const effectiveHillPreference: HillPreference = isCustomElevation
          ? 'balanced'
          : hillMode;
        const effectiveTargetElevation = isCustomElevation
          ? targetElevation
          : 0;

        // Stage 1: Instant route calculation (Valhalla)
        const generated = await apiClient.generateRoute(
          {
            start: { lat: startPoint.lat, lon: startPoint.lng },
            end: isLoop
              ? { lat: startPoint.lat, lon: startPoint.lng }
              : { lat: endPoint.lat, lon: endPoint.lng },
            waypoints: currentWaypoints.map((wp) => ({
              lat: wp.location.lat,
              lon: wp.location.lng,
            })),
            preferences: {
              target_distance_km: targetDistance,
              target_elevation_gain_m: effectiveTargetElevation,
              target_cycleway_ratio_pct: targetCyclewayRatio,
              bike_type: bikeType,
              hill_preference: effectiveHillPreference,
              road_preference: roadPreference,
              loop: isLoop,
            },
          },
          controller.signal,
        );

        if (controller.signal.aborted) return;

        setRouteData({
          routeId: generated.route_id,
          summary: generated.summary,
          geometry: generated.geometry,
          elevationProfile: generated.elevation_profile,
          stops: [],
          spotProvider: null,
        });
        setLoading(false);
        toast.success(UI_TEXT.TITLES.ROUTE_RESULT, { id: toastId });

        // Stage 2: Parallel async enrichment (GSI Elevation + Along-route Spots)
        setElevationLoading(true);
        setSpotsLoading(true);

        const elevationTask = apiClient
          .fetchElevationProfile(
            {
              geometry: generated.geometry,
              sample_interval_m: 50,
            },
            controller.signal,
          )
          .then((elevRes) => {
            if (controller.signal.aborted) return;
            setRouteData((prev) => {
              if (!prev || prev.routeId !== generated.route_id) return prev;
              return {
                ...prev,
                summary: {
                  ...prev.summary,
                  total_elevation_gain_m:
                    elevRes.summary.total_elevation_gain_m,
                  total_elevation_loss_m:
                    elevRes.summary.total_elevation_loss_m,
                  max_elevation_m: elevRes.summary.max_elevation_m,
                  min_elevation_m: elevRes.summary.min_elevation_m,
                  elevation_source: elevRes.source,
                },
                elevationProfile: elevRes.profile,
              };
            });
          })
          .catch(() => {
            // Keep Valhalla estimate gracefully if GSI elevation fails
          })
          .finally(() => {
            if (!controller.signal.aborted) {
              setElevationLoading(false);
            }
          });

        const activeCategories: SpotCategory[] =
          spotCategories.length > 0 ? spotCategories : ['cafe'];

        const spotsTask = apiClient
          .fetchSpotsAlongRoute(
            {
              geometry: generated.geometry,
              categories: activeCategories,
              max_results: 10,
              max_detour_m: 1000,
            },
            controller.signal,
          )
          .then((spotsRes) => {
            if (controller.signal.aborted) return;
            setRouteData((prev) => {
              if (!prev || prev.routeId !== generated.route_id) return prev;
              return {
                ...prev,
                stops: spotsRes.stops,
                spotProvider: spotsRes.provider,
              };
            });
          })
          .catch(() => {
            // Keep route visible even if spot search fails
          })
          .finally(() => {
            if (!controller.signal.aborted) {
              setSpotsLoading(false);
            }
          });

        await Promise.all([elevationTask, spotsTask]);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          toast.dismiss(toastId);
          return;
        }
        if (controller.signal.aborted) {
          toast.dismiss(toastId);
          return;
        }
        const errorMessage =
          err instanceof Error
            ? err.message
            : UI_TEXT.MESSAGES.UNEXPECTED_ERROR;
        setError(errorMessage);
        setLoading(false);
        toast.error(errorMessage || UI_TEXT.MESSAGES.ROUTE_SEARCH_ERROR, {
          id: toastId,
        });
      }
    },
    [
      startPoint,
      endPoint,
      waypoints,
      targetDistance,
      targetElevation,
      targetCyclewayRatio,
      bikeType,
      hillMode,
      roadPreference,
      isLoop,
      spotCategories,
      apiClient,
    ],
  );

  return {
    routeData,
    loading,
    elevationLoading,
    spotsLoading,
    error,
    generateRoute,
    cancelSearch,
    resetRoute,
  };
};
