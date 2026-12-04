'use client';

import { InfoWindow, Map, Marker, useMap } from '@vis.gl/react-google-maps';
import { MapPin, Plus } from 'lucide-react';
import { memo, useEffect } from 'react';
import { RoutePolyline } from '@/components/RoutePolyline';
import { APP_CONFIG, UI_TEXT } from '@/config/constants';
import type { Location, RouteViewModel, Stop } from '@/types';

interface MapCameraControllerProps {
  panTarget: Location | null;
}

const MapCameraController = ({ panTarget }: MapCameraControllerProps) => {
  const map = useMap();

  useEffect(() => {
    if (!map || !panTarget) return;
    map.panTo({ lat: panTarget.lat, lng: panTarget.lng });
  }, [map, panTarget]);

  return null;
};

interface MapContainerProps {
  hasApiKey: boolean;
  panTarget: Location | null;
  routeData: RouteViewModel | null;
  selectedSpot: Stop | null;
  setSelectedSpot: (stop: Stop | null) => void;
  onSpotClick: (stop: Stop) => void;
  onAddWaypoint: (stop: Stop) => void;
}

export const MapContainer = memo(
  ({
    hasApiKey,
    panTarget,
    routeData,
    selectedSpot,
    setSelectedSpot,
    onSpotClick,
    onAddWaypoint,
  }: MapContainerProps) => {
    if (!hasApiKey) {
      return (
        <div className="w-full h-full bg-gray-100 flex items-center justify-center">
          <div className="text-center p-8">
            <MapPin size={48} className="mx-auto text-gray-400 mb-4" />
            <h2 className="text-xl font-semibold text-gray-600">
              {UI_TEXT.TITLES.GOOGLE_MAPS_AREA}
            </h2>
            <p className="text-gray-500 mt-2">
              {UI_TEXT.MESSAGES.API_KEY_MISSING}
            </p>
            <p className="text-sm text-gray-400 mt-4">
              {UI_TEXT.MESSAGES.API_KEY_INSTRUCTION}
            </p>
          </div>
        </div>
      );
    }

    return (
      <div className="w-full h-full bg-gray-100 relative">
        <Map
          className="w-full h-full"
          defaultCenter={APP_CONFIG.DEFAULT_MAP_CENTER}
          defaultZoom={APP_CONFIG.GOOGLE_MAPS.DEFAULT_ZOOM}
          gestureHandling={'greedy'}
          disableDefaultUI={true}
        >
          <MapCameraController panTarget={panTarget} />
          {routeData?.geometry && (
            <RoutePolyline encodedGeometry={routeData.geometry} />
          )}
          {routeData?.stops.map((stop) => (
            <Marker
              key={stop.id}
              position={{ lat: stop.location.lat, lng: stop.location.lon }}
              onClick={() => onSpotClick(stop)}
            />
          ))}
          {selectedSpot && (
            <InfoWindow
              position={{
                lat: selectedSpot.location.lat,
                lng: selectedSpot.location.lon,
              }}
              onCloseClick={() => setSelectedSpot(null)}
            >
              <div className="p-2 min-w-[160px]">
                <h3 className="font-bold text-sm mb-1 text-gray-800">
                  {selectedSpot.name}
                </h3>
                <div className="flex items-center gap-2 mb-2">
                  <span className="bg-blue-100 text-blue-800 text-xs px-1.5 py-0.5 rounded capitalize">
                    {selectedSpot.category}
                  </span>
                  <span className="text-orange-500 font-bold text-xs">
                    ★ {selectedSpot.rating.toFixed(1)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onAddWaypoint(selectedSpot)}
                  className="w-full bg-blue-600 text-white text-xs px-2 py-1.5 rounded hover:bg-blue-700 flex items-center justify-center gap-1 transition-colors"
                >
                  <Plus size={12} />
                  {UI_TEXT.BUTTONS.ADD_WAYPOINT}
                </button>
              </div>
            </InfoWindow>
          )}
        </Map>
      </div>
    );
  },
);

MapContainer.displayName = 'MapContainer';
