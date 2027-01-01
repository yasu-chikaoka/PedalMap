import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { APP_CONFIG, UI_TEXT } from '@/config/constants';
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
  elevationError: string | null;
  spotsError: string | null;
  generateRoute: (overridingWaypoints?: Waypoint[]) => Promise<void>;
  selectAlternative: (alternativeIndex: number) => Promise<void>;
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
  const [elevationError, setElevationError] = useState<string | null>(null);
  const [spotsError, setSpotsError] = useState<string | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const routeDataRef = useRef<RouteViewModel | null>(routeData);

  // Keep latest form values in a ref (synced in an effect per React 19 rules) so
  // generateRoute maintains a stable reference and preserves React.memo(MapContainer).
  const latestParamsRef = useRef({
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
  });

  useEffect(() => {
    routeDataRef.current = routeData;
  }, [routeData]);

  useEffect(() => {
    latestParamsRef.current = {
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
    };
  }, [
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
  ]);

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
    setElevationError(null);
    setSpotsError(null);
  }, [cancelSearch]);

  const enrichRoute = useCallback(
    async (
      routeId: string,
      geometry: string,
      categories: SpotCategory[],
      controller: AbortController,
    ) => {
      setElevationLoading(true);
      setSpotsLoading(true);
      setElevationError(null);
      setSpotsError(null);

      const elevationTask = apiClient
        .fetchElevationProfile(
          {
            geometry,
            sample_interval_m: 50,
          },
          controller.signal,
        )
        .then((elevRes) => {
          if (controller.signal.aborted) return;
          setRouteData((prev) => {
            if (!prev || prev.routeId !== routeId) return prev;
            return {
              ...prev,
              summary: {
                ...prev.summary,
                total_elevation_gain_m: elevRes.summary.total_elevation_gain_m,
                total_elevation_loss_m: elevRes.summary.total_elevation_loss_m,
                max_elevation_m: elevRes.summary.max_elevation_m,
                min_elevation_m: elevRes.summary.min_elevation_m,
                elevation_source: elevRes.source,
              },
              elevationProfile: elevRes.profile,
            };
          });
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setElevationError(UI_TEXT.MESSAGES.ELEVATION_PROFILE_UNAVAILABLE);
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setElevationLoading(false);
          }
        });

      const activeCategories: SpotCategory[] =
        categories.length > 0 ? categories : ['cafe'];

      const spotsTask = apiClient
        .fetchSpotsAlongRoute(
          {
            geometry,
            categories: activeCategories,
            max_results: 10,
            max_detour_m: 1000,
          },
          controller.signal,
        )
        .then((spotsRes) => {
          if (controller.signal.aborted) return;
          setRouteData((prev) => {
            if (!prev || prev.routeId !== routeId) return prev;
            return {
              ...prev,
              stops: spotsRes.stops,
              spotProvider: spotsRes.provider,
            };
          });
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setSpotsError(UI_TEXT.MESSAGES.SPOTS_LOAD_WARNING);
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setSpotsLoading(false);
          }
        });

      await Promise.all([elevationTask, spotsTask]);
    },
    [apiClient],
  );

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
      setElevationError(null);
      setSpotsError(null);

      const toastId = toast.loading(UI_TEXT.BUTTONS.SEARCHING);
      const params = latestParamsRef.current;
      const rawWaypoints = Array.isArray(overridingWaypoints)
        ? overridingWaypoints
        : params.waypoints;

      // Drop unconfirmed placeholder waypoints and enforce API maximum
      const confirmedWaypoints = rawWaypoints.filter(
        (wp) =>
          wp.isConfirmed !== false &&
          Number.isFinite(wp.location.lat) &&
          Number.isFinite(wp.location.lng),
      );
      if (confirmedWaypoints.length < rawWaypoints.length) {
        toast(UI_TEXT.MESSAGES.UNCONFIRMED_WAYPOINTS_SKIPPED, { icon: 'ℹ️' });
      }
      const validWaypoints = confirmedWaypoints.slice(
        0,
        APP_CONFIG.ROUTES.MAX_WAYPOINTS,
      );

      try {
        const effectiveHillPreference: HillPreference =
          params.hillMode === 'custom' ? 'balanced' : params.hillMode;
        const effectiveTargetElevation =
          params.hillMode === 'custom' ? params.targetElevation : 0;

        // Stage 1: Instant route calculation (Valhalla)
        const generated = await apiClient.generateRoute(
          {
            start: { lat: params.startPoint.lat, lon: params.startPoint.lng },
            end: params.isLoop
              ? { lat: params.startPoint.lat, lon: params.startPoint.lng }
              : { lat: params.endPoint.lat, lon: params.endPoint.lng },
            waypoints: validWaypoints.map((wp) => ({
              lat: wp.location.lat,
              lon: wp.location.lng,
            })),
            preferences: {
              target_distance_km: params.targetDistance,
              target_elevation_gain_m: effectiveTargetElevation,
              target_cycleway_ratio_pct: params.targetCyclewayRatio,
              bike_type: params.bikeType,
              hill_preference: effectiveHillPreference,
              road_preference: params.roadPreference,
              loop: params.isLoop,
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
          alternatives: generated.alternatives ?? [],
          requestedTargetCyclewayRatio: params.targetCyclewayRatio,
          stops: [],
          spotProvider: null,
        });
        setLoading(false);
        toast.success(UI_TEXT.TITLES.ROUTE_RESULT, { id: toastId });

        // Stage 2: Parallel async enrichment (GSI Elevation + Along-route Spots)
        await enrichRoute(
          generated.route_id,
          generated.geometry,
          params.spotCategories,
          controller,
        );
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
    [apiClient, enrichRoute],
  );

  const selectAlternative = useCallback(
    async (alternativeIndex: number) => {
      const current = routeDataRef.current;
      if (!current) return;
      const chosen = current.alternatives[alternativeIndex];
      if (!chosen) return;

      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      const swappedAlternatives = current.alternatives.map((alt, idx) =>
        idx === alternativeIndex
          ? { summary: current.summary, geometry: current.geometry }
          : alt,
      );
      const nextRouteId = `${current.routeId}_alt_${alternativeIndex}_${Date.now()}`;

      setError(null);
      setRouteData({
        routeId: nextRouteId,
        summary: chosen.summary,
        geometry: chosen.geometry,
        elevationProfile: [],
        alternatives: swappedAlternatives,
        requestedTargetCyclewayRatio: current.requestedTargetCyclewayRatio,
        stops: [],
        spotProvider: null,
      });
      toast.success('代替ルートに切り替えました');

      await enrichRoute(
        nextRouteId,
        chosen.geometry,
        latestParamsRef.current.spotCategories,
        controller,
      );
    },
    [enrichRoute],
  );

  return {
    routeData,
    loading,
    elevationLoading,
    spotsLoading,
    error,
    elevationError,
    spotsError,
    generateRoute,
    selectAlternative,
    cancelSearch,
    resetRoute,
  };
};
