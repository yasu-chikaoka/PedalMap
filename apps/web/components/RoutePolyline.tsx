'use client';

import { useMap, useMapsLibrary } from '@vis.gl/react-google-maps';
import { useEffect, useRef } from 'react';

interface RoutePolylineProps {
  encodedGeometry: string;
}

export const RoutePolyline = ({ encodedGeometry }: RoutePolylineProps) => {
  const map = useMap();
  const geometryLibrary = useMapsLibrary('geometry');
  const polylineRef = useRef<google.maps.Polyline | null>(null);
  const fittedGeometryRef = useRef<string | null>(null);

  useEffect(() => {
    if (!map || !geometryLibrary) return;

    if (polylineRef.current) {
      polylineRef.current.setMap(null);
    }

    const path = geometryLibrary.encoding.decodePath(encodedGeometry);

    const newPolyline = new google.maps.Polyline({
      path,
      geodesic: true,
      strokeColor: '#2563eb',
      strokeOpacity: 0.85,
      strokeWeight: 5,
    });

    newPolyline.setMap(map);
    polylineRef.current = newPolyline;

    if (fittedGeometryRef.current !== encodedGeometry && path.length > 0) {
      const bounds = new google.maps.LatLngBounds();
      path.forEach((point) => bounds.extend(point));
      if (!bounds.isEmpty()) {
        map.fitBounds(bounds);
        fittedGeometryRef.current = encodedGeometry;
      }
    }

    return () => {
      newPolyline.setMap(null);
    };
  }, [map, geometryLibrary, encodedGeometry]);

  return null;
};
