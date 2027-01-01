'use client';

import {
  Activity,
  Bike,
  MapPin,
  Navigation,
  RefreshCw,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useCallback } from 'react';
import { PlaceAutocomplete } from '@/components/PlaceAutocomplete';
import { RouteStats } from '@/components/RouteStats';
import { WaypointsList } from '@/components/WaypointsList';
import {
  APP_CONFIG,
  BIKE_TYPE_OPTIONS,
  hasValidGoogleMapsApiKey,
  HILL_MODE_OPTIONS,
  ROAD_PREFERENCE_OPTIONS,
  SPOT_CATEGORY_OPTIONS,
  UI_TEXT,
} from '@/config/constants';
import type {
  BikeType,
  HillMode,
  Location,
  RoadPreference,
  RouteViewModel,
  SpotCategory,
  Stop,
  Waypoint,
} from '@/types';

interface ControlPanelProps {
  startPoint: Location;
  setStartPoint: React.Dispatch<React.SetStateAction<Location>>;
  endPoint: Location;
  setEndPoint: React.Dispatch<React.SetStateAction<Location>>;
  waypoints: Waypoint[];
  setWaypoints: React.Dispatch<React.SetStateAction<Waypoint[]>>;
  startPlaceName: string;
  setStartPlaceName: (name: string) => void;
  endPlaceName: string;
  setEndPlaceName: (name: string) => void;
  targetDistance: number;
  setTargetDistance: (dist: number) => void;
  targetElevation: number;
  setTargetElevation: (elev: number) => void;
  targetCyclewayRatio: number;
  setTargetCyclewayRatio: (ratio: number) => void;
  bikeType: BikeType;
  setBikeType: (type: BikeType) => void;
  hillMode: HillMode;
  setHillMode: (mode: HillMode) => void;
  roadPreference: RoadPreference;
  setRoadPreference: (pref: RoadPreference) => void;
  isLoop: boolean;
  setIsLoop: (loop: boolean) => void;
  spotCategories: SpotCategory[];
  setSpotCategories: React.Dispatch<React.SetStateAction<SpotCategory[]>>;
  loading: boolean;
  elevationLoading: boolean;
  spotsLoading: boolean;
  error: string | null;
  elevationError: string | null;
  spotsError: string | null;
  routeData: RouteViewModel | null;
  onGenerate: () => void;
  onSelectAlternative: (index: number) => void;
  onCancel: () => void;
  onClear: () => void;
  onGetCurrentLocation: () => void;
  onSpotClick: (stop: Stop) => void;
}

export const ControlPanel = ({
  startPoint,
  setStartPoint,
  endPoint,
  setEndPoint,
  waypoints,
  setWaypoints,
  startPlaceName,
  setStartPlaceName,
  endPlaceName,
  setEndPlaceName,
  targetDistance,
  setTargetDistance,
  targetElevation,
  setTargetElevation,
  targetCyclewayRatio,
  setTargetCyclewayRatio,
  bikeType,
  setBikeType,
  hillMode,
  setHillMode,
  roadPreference,
  setRoadPreference,
  isLoop,
  setIsLoop,
  spotCategories,
  setSpotCategories,
  loading,
  elevationLoading,
  spotsLoading,
  error,
  elevationError,
  spotsError,
  routeData,
  onGenerate,
  onSelectAlternative,
  onCancel,
  onClear,
  onGetCurrentLocation,
  onSpotClick,
}: ControlPanelProps) => {
  const hasApiKey = hasValidGoogleMapsApiKey(APP_CONFIG.GOOGLE_MAPS.API_KEY);

  const handleStartPlaceSelect = useCallback(
    (place: google.maps.places.PlaceResult, inputValue: string) => {
      if (place.geometry?.location) {
        setStartPoint({
          lat: place.geometry.location.lat(),
          lng: place.geometry.location.lng(),
        });
        setStartPlaceName(inputValue || place.name || '');
      }
    },
    [setStartPoint, setStartPlaceName],
  );

  const handleEndPlaceSelect = useCallback(
    (place: google.maps.places.PlaceResult, inputValue: string) => {
      if (place.geometry?.location) {
        setEndPoint({
          lat: place.geometry.location.lat(),
          lng: place.geometry.location.lng(),
        });
        setEndPlaceName(inputValue || place.name || '');
      }
    },
    [setEndPoint, setEndPlaceName],
  );

  const toggleSpotCategory = (category: SpotCategory) => {
    setSpotCategories((prev) => {
      if (prev.includes(category)) {
        return prev.length > 1 ? prev.filter((c) => c !== category) : prev;
      }
      return [...prev, category];
    });
  };

  return (
    <div className="w-full md:w-[420px] shrink-0 p-5 bg-white shadow-lg z-10 overflow-y-auto h-full">
      <h1 className="text-2xl font-bold mb-5 text-gray-800 flex items-center gap-2">
        <Activity className="text-blue-600" />
        {UI_TEXT.TITLES.APP_NAME}
      </h1>

      <div className="space-y-5">
        {/* Start / End / Waypoints */}
        <div className="p-4 bg-gray-50 rounded-lg border border-gray-200 space-y-4">
          <h2 className="font-semibold text-gray-700 flex items-center gap-2">
            <MapPin size={18} /> {UI_TEXT.TITLES.START_END}
          </h2>

          <div>
            <div className="flex justify-between items-center mb-1">
              <label className="block text-sm font-medium text-gray-700">
                {UI_TEXT.LABELS.START}
              </label>
              <button
                type="button"
                onClick={onGetCurrentLocation}
                className="text-xs text-blue-600 hover:text-blue-800 flex items-center gap-1 font-medium transition-colors"
                title="現在地を取得"
              >
                <Navigation size={12} /> {UI_TEXT.LABELS.CURRENT_LOCATION}
              </button>
            </div>
            {hasApiKey ? (
              <PlaceAutocomplete
                onPlaceSelect={handleStartPlaceSelect}
                placeholder={UI_TEXT.PLACEHOLDERS.START_SEARCH}
                value={startPlaceName}
              />
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  step="0.0001"
                  aria-label="Start Lat"
                  value={startPoint.lat}
                  onChange={(e) =>
                    setStartPoint((prev) => ({
                      ...prev,
                      lat: parseFloat(e.target.value) || 0,
                    }))
                  }
                  className="w-full p-2 border rounded text-sm text-gray-900 bg-white"
                />
                <input
                  type="number"
                  step="0.0001"
                  aria-label="Start Lng"
                  value={startPoint.lng}
                  onChange={(e) =>
                    setStartPoint((prev) => ({
                      ...prev,
                      lng: parseFloat(e.target.value) || 0,
                    }))
                  }
                  className="w-full p-2 border rounded text-sm text-gray-900 bg-white"
                />
              </div>
            )}
          </div>

          <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={isLoop}
              onChange={(e) => setIsLoop(e.target.checked)}
              className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
            />
            <RefreshCw size={14} className="text-blue-600" />
            {UI_TEXT.LABELS.LOOP_ROUTE}
          </label>

          {!isLoop && (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                {UI_TEXT.LABELS.END}
              </label>
              {hasApiKey ? (
                <PlaceAutocomplete
                  onPlaceSelect={handleEndPlaceSelect}
                  placeholder={UI_TEXT.PLACEHOLDERS.END_SEARCH}
                  value={endPlaceName}
                />
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    step="0.0001"
                    aria-label="End Lat"
                    value={endPoint.lat}
                    onChange={(e) =>
                      setEndPoint((prev) => ({
                        ...prev,
                        lat: parseFloat(e.target.value) || 0,
                      }))
                    }
                    className="w-full p-2 border rounded text-sm text-gray-900 bg-white"
                  />
                  <input
                    type="number"
                    step="0.0001"
                    aria-label="End Lng"
                    value={endPoint.lng}
                    onChange={(e) =>
                      setEndPoint((prev) => ({
                        ...prev,
                        lng: parseFloat(e.target.value) || 0,
                      }))
                    }
                    className="w-full p-2 border rounded text-sm text-gray-900 bg-white"
                  />
                </div>
              )}
            </div>
          )}

          <div className="pt-2 border-t border-gray-200">
            <WaypointsList
              waypoints={waypoints}
              setWaypoints={setWaypoints}
              apiKey={hasApiKey ? APP_CONFIG.GOOGLE_MAPS.API_KEY : ''}
            />
          </div>
        </div>

        {/* Cycling Preferences */}
        <div className="p-4 bg-gray-50 rounded-lg border border-gray-200 space-y-4">
          <h2 className="font-semibold text-gray-700 flex items-center gap-2">
            <Bike size={18} /> {UI_TEXT.TITLES.ROUTE_PREFERENCES}
          </h2>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="bike-type"
                className="block text-xs font-medium text-gray-700 mb-1"
              >
                {UI_TEXT.LABELS.BIKE_TYPE}
              </label>
              <select
                id="bike-type"
                value={bikeType}
                onChange={(e) => setBikeType(e.target.value as BikeType)}
                className="w-full p-2 border border-gray-300 rounded text-sm text-gray-900 bg-white"
              >
                {BIKE_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="hill-preference"
                className="block text-xs font-medium text-gray-700 mb-1"
              >
                {UI_TEXT.LABELS.HILL_PREFERENCE}
              </label>
              <select
                id="hill-preference"
                value={hillMode}
                onChange={(e) => setHillMode(e.target.value as HillMode)}
                className="w-full p-2 border border-gray-300 rounded text-sm text-gray-900 bg-white"
              >
                {HILL_MODE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {hillMode === 'custom' && (
            <div>
              <label
                htmlFor="target-elevation"
                className="block text-xs font-medium text-gray-700 mb-1"
              >
                {UI_TEXT.LABELS.TARGET_ELEVATION}
              </label>
              <input
                id="target-elevation"
                type="number"
                min={APP_CONFIG.ROUTES.MIN_ELEVATION_M}
                max={APP_CONFIG.ROUTES.MAX_ELEVATION_M}
                step={50}
                value={targetElevation}
                onChange={(e) =>
                  setTargetElevation(Math.max(0, Number(e.target.value) || 0))
                }
                className="w-full p-2 border border-blue-300 rounded text-sm text-gray-900 bg-white"
              />
            </div>
          )}

          <div>
            <label
              htmlFor="road-preference"
              className="block text-xs font-medium text-gray-700 mb-1"
            >
              {UI_TEXT.LABELS.ROAD_PREFERENCE}
            </label>
            <select
              id="road-preference"
              value={roadPreference}
              onChange={(e) =>
                setRoadPreference(e.target.value as RoadPreference)
              }
              className="w-full p-2 border border-gray-300 rounded text-sm text-gray-900 bg-white"
            >
              {ROAD_PREFERENCE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="flex justify-between items-center mb-1">
              <label
                htmlFor="target-cycleway-ratio"
                className="block text-xs font-medium text-gray-700"
              >
                {UI_TEXT.LABELS.TARGET_CYCLEWAY_RATIO}
              </label>
              <span className="text-xs font-mono font-semibold text-blue-700">
                {targetCyclewayRatio === 0
                  ? '自動（道路優先に従う）'
                  : `目標 ${targetCyclewayRatio}%`}
              </span>
            </div>
            <input
              id="target-cycleway-ratio"
              type="range"
              min={0}
              max={100}
              step={5}
              value={targetCyclewayRatio}
              onChange={(e) => setTargetCyclewayRatio(Number(e.target.value))}
              className="w-full accent-blue-600 cursor-pointer"
            />
            <div className="flex justify-between text-[10px] text-gray-400">
              <span>指定なし (0%)</span>
              <span>50%</span>
              <span>100%</span>
            </div>
          </div>

          <div>
            <label
              htmlFor="target-distance"
              className="block text-xs font-medium text-gray-700 mb-1"
            >
              {UI_TEXT.LABELS.TARGET_DISTANCE}
            </label>
            <input
              id="target-distance"
              type="number"
              min={0}
              max={APP_CONFIG.ROUTES.MAX_DISTANCE_KM}
              value={targetDistance}
              onChange={(e) =>
                setTargetDistance(Math.max(0, Number(e.target.value) || 0))
              }
              className="w-full p-2 border border-gray-300 rounded text-sm text-gray-900 bg-white"
            />
          </div>

          <div>
            <span className="block text-xs font-medium text-gray-700 mb-1.5">
              {UI_TEXT.LABELS.SPOT_CATEGORIES}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {SPOT_CATEGORY_OPTIONS.map((cat) => {
                const active = spotCategories.includes(cat.value);
                return (
                  <button
                    key={cat.value}
                    type="button"
                    onClick={() => toggleSpotCategory(cat.value)}
                    className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                      active
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-100'
                    }`}
                  >
                    {cat.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onGenerate}
            disabled={loading}
            className="flex-1 bg-blue-600 text-white py-3 rounded-lg font-semibold hover:bg-blue-700 disabled:bg-blue-300 transition-colors shadow-sm"
          >
            {loading
              ? UI_TEXT.BUTTONS.SEARCHING
              : UI_TEXT.BUTTONS.GENERATE_ROUTE}
          </button>
          {(loading || elevationLoading || spotsLoading) && (
            <button
              type="button"
              onClick={onCancel}
              className="px-3 py-3 rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-100 flex items-center gap-1 text-sm font-medium"
              aria-label={UI_TEXT.BUTTONS.CANCEL}
            >
              <XCircle size={16} />
              {UI_TEXT.BUTTONS.CANCEL}
            </button>
          )}
          {!loading && (routeData || error) && (
            <button
              type="button"
              onClick={onClear}
              className="px-3 py-3 rounded-lg border border-gray-300 text-gray-700 hover:bg-red-50 hover:text-red-600 hover:border-red-200 flex items-center gap-1 text-sm font-medium transition-colors"
              aria-label={UI_TEXT.BUTTONS.CLEAR_ROUTE}
              title="表示中のルートをクリア"
            >
              <Trash2 size={16} />
              {UI_TEXT.BUTTONS.CLEAR_ROUTE}
            </button>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-lg text-sm"
          >
            {error}
          </div>
        )}

        {routeData && (
          <RouteStats
            routeData={routeData}
            elevationLoading={elevationLoading}
            spotsLoading={spotsLoading}
            elevationError={elevationError}
            spotsError={spotsError}
            onSpotClick={onSpotClick}
            onSelectAlternative={onSelectAlternative}
          />
        )}
      </div>
    </div>
  );
};
