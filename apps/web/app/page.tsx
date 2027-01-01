'use client';

import { APIProvider } from '@vis.gl/react-google-maps';
import { useCallback, useState } from 'react';
import { Toaster, toast } from 'react-hot-toast';
import { ControlPanel } from '@/components/ControlPanel';
import { MapContainer } from '@/components/MapContainer';
import {
  APP_CONFIG,
  hasValidGoogleMapsApiKey,
  UI_TEXT,
} from '@/config/constants';
import { useRoute } from '@/hooks/useRoute';
import type {
  BikeType,
  HillMode,
  Location,
  RoadPreference,
  SpotCategory,
  Stop,
  Waypoint,
} from '@/types';

export default function Home() {
  const [startPoint, setStartPoint] = useState<Location>(
    APP_CONFIG.DEFAULT_LOCATIONS.START,
  );
  const [endPoint, setEndPoint] = useState<Location>(
    APP_CONFIG.DEFAULT_LOCATIONS.END,
  );
  const [waypoints, setWaypoints] = useState<Waypoint[]>([]);
  const [startPlaceName, setStartPlaceName] = useState(
    APP_CONFIG.DEFAULT_LOCATIONS.START.name || '',
  );
  const [endPlaceName, setEndPlaceName] = useState(
    APP_CONFIG.DEFAULT_LOCATIONS.END.name || '',
  );
  const [targetDistance, setTargetDistance] = useState<number>(
    APP_CONFIG.ROUTES.DEFAULT_DISTANCE_KM,
  );
  const [targetElevation, setTargetElevation] = useState<number>(
    APP_CONFIG.ROUTES.DEFAULT_ELEVATION_M,
  );
  const [targetCyclewayRatio, setTargetCyclewayRatio] = useState<number>(
    APP_CONFIG.ROUTES.DEFAULT_CYCLEWAY_RATIO_PCT,
  );
  const [bikeType, setBikeType] = useState<BikeType>(
    APP_CONFIG.ROUTES.DEFAULT_BIKE_TYPE,
  );
  const [hillMode, setHillMode] = useState<HillMode>(
    APP_CONFIG.ROUTES.DEFAULT_HILL_MODE,
  );
  const [roadPreference, setRoadPreference] = useState<RoadPreference>(
    APP_CONFIG.ROUTES.DEFAULT_ROAD_PREFERENCE,
  );
  const [isLoop, setIsLoop] = useState<boolean>(false);
  const [spotCategories, setSpotCategories] = useState<SpotCategory[]>(
    APP_CONFIG.ROUTES.DEFAULT_SPOT_CATEGORIES,
  );
  const [selectedSpot, setSelectedSpot] = useState<Stop | null>(null);
  const [panTarget, setPanTarget] = useState<Location | null>(null);

  const {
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
  } = useRoute({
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

  const updateStartPoint = useCallback(
    (updater: React.SetStateAction<Location>) => {
      setStartPoint((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        setPanTarget({ lat: next.lat, lng: next.lng });
        return next;
      });
    },
    [],
  );

  const handleSpotClick = useCallback((stop: Stop) => {
    setSelectedSpot(stop);
    setPanTarget({ lat: stop.location.lat, lng: stop.location.lon });
  }, []);

  const handleClearRoute = useCallback(() => {
    resetRoute();
    setSelectedSpot(null);
  }, [resetRoute]);

  const handleAddWaypoint = useCallback(
    (stop: Stop) => {
      if (waypoints.length >= APP_CONFIG.ROUTES.MAX_WAYPOINTS) {
        toast.error(UI_TEXT.MESSAGES.WAYPOINT_LIMIT_REACHED);
        return;
      }

      const exists = waypoints.some(
        (wp) =>
          wp.location.lat === stop.location.lat &&
          wp.location.lng === stop.location.lon,
      );

      if (exists) {
        toast.error(UI_TEXT.MESSAGES.WAYPOINT_EXISTS);
        return;
      }

      const newWaypoint: Waypoint = {
        id: crypto.randomUUID(),
        name: stop.name,
        location: { lat: stop.location.lat, lng: stop.location.lon },
        isConfirmed: true,
      };

      const newWaypoints = [...waypoints, newWaypoint];
      setWaypoints(newWaypoints);
      setSelectedSpot(null);
      toast.success('経由地を追加しました');
      void generateRoute(newWaypoints);
    },
    [waypoints, generateRoute],
  );

  const getCurrentLocation = useCallback(() => {
    if (!navigator.geolocation) {
      toast.error(UI_TEXT.MESSAGES.GEOLOCATION_NOT_SUPPORTED);
      return;
    }

    const toastId = toast.loading('現在地を取得中...');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude } = position.coords;
        updateStartPoint((prev) => ({
          ...prev,
          lat: latitude,
          lng: longitude,
        }));
        setStartPlaceName(UI_TEXT.LABELS.CURRENT_LOCATION);
        toast.success('現在地を取得しました', { id: toastId });
      },
      () => {
        toast.error(UI_TEXT.MESSAGES.GEOLOCATION_ERROR, { id: toastId });
      },
    );
  }, [updateStartPoint]);

  const hasApiKey = hasValidGoogleMapsApiKey(APP_CONFIG.GOOGLE_MAPS.API_KEY);

  const content = (
    <div className="flex flex-col md:flex-row h-screen w-screen overflow-hidden">
      <ControlPanel
        startPoint={startPoint}
        setStartPoint={updateStartPoint}
        endPoint={endPoint}
        setEndPoint={setEndPoint}
        waypoints={waypoints}
        setWaypoints={setWaypoints}
        startPlaceName={startPlaceName}
        setStartPlaceName={setStartPlaceName}
        endPlaceName={endPlaceName}
        setEndPlaceName={setEndPlaceName}
        targetDistance={targetDistance}
        setTargetDistance={setTargetDistance}
        targetElevation={targetElevation}
        setTargetElevation={setTargetElevation}
        targetCyclewayRatio={targetCyclewayRatio}
        setTargetCyclewayRatio={setTargetCyclewayRatio}
        bikeType={bikeType}
        setBikeType={setBikeType}
        hillMode={hillMode}
        setHillMode={setHillMode}
        roadPreference={roadPreference}
        setRoadPreference={setRoadPreference}
        isLoop={isLoop}
        setIsLoop={setIsLoop}
        spotCategories={spotCategories}
        setSpotCategories={setSpotCategories}
        loading={loading}
        elevationLoading={elevationLoading}
        spotsLoading={spotsLoading}
        error={error}
        elevationError={elevationError}
        spotsError={spotsError}
        routeData={routeData}
        onGenerate={() => void generateRoute()}
        onSelectAlternative={(idx) => void selectAlternative(idx)}
        onCancel={cancelSearch}
        onClear={handleClearRoute}
        onGetCurrentLocation={getCurrentLocation}
        onSpotClick={handleSpotClick}
      />
      <div className="flex-1 h-full relative">
        <MapContainer
          hasApiKey={hasApiKey}
          panTarget={panTarget}
          routeData={routeData}
          selectedSpot={selectedSpot}
          setSelectedSpot={setSelectedSpot}
          onSpotClick={handleSpotClick}
          onAddWaypoint={handleAddWaypoint}
        />
      </div>
    </div>
  );

  return (
    <main className="h-screen w-screen overflow-hidden">
      <Toaster position="top-right" />
      {hasApiKey ? (
        <APIProvider
          apiKey={APP_CONFIG.GOOGLE_MAPS.API_KEY}
          libraries={APP_CONFIG.GOOGLE_MAPS.LIBRARIES}
        >
          {content}
        </APIProvider>
      ) : (
        content
      )}
    </main>
  );
}
