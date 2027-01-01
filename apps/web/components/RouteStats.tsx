'use client';

import {
  Clock,
  ExternalLink,
  Loader2,
  MapPin,
  Mountain,
  ShieldCheck,
} from 'lucide-react';
import { ElevationChart } from '@/components/ElevationChart';
import { UI_TEXT } from '@/config/constants';
import type { ElevationSource, RouteViewModel, Stop } from '@/types';

interface RouteStatsProps {
  routeData: RouteViewModel;
  elevationLoading: boolean;
  spotsLoading: boolean;
  elevationError?: string | null;
  spotsError?: string | null;
  onSpotClick: (stop: Stop) => void;
  onSelectAlternative?: (index: number) => void;
}

const ELEVATION_SOURCE_LABELS: Record<ElevationSource, string> = {
  valhalla: 'Valhalla 概算',
  gsi_dem5a: '国土地理院 5m DEM',
  gsi_dem10b: '国土地理院 10m DEM',
};

const CATEGORY_LABELS: Record<Stop['category'], string> = {
  cafe: 'カフェ',
  restaurant: '食事',
  convenience_store: 'コンビニ',
  scenic: '絶景',
};

export const RouteStats = ({
  routeData,
  elevationLoading,
  spotsLoading,
  elevationError = null,
  spotsError = null,
  onSpotClick,
  onSelectAlternative,
}: RouteStatsProps) => {
  const targetCyclewayRatio = routeData.requestedTargetCyclewayRatio;
  const actualCyclewayPct = routeData.summary.cycleway_ratio_pct;
  const safetyScore = routeData.summary.safety_score;
  const cyclewayTargetMet =
    actualCyclewayPct !== undefined &&
    targetCyclewayRatio > 0 &&
    Math.abs(actualCyclewayPct - targetCyclewayRatio) <= 10;

  return (
    <div className="p-4 bg-green-50 border border-green-200 rounded-lg space-y-3">
      <div className="flex items-center justify-between gap-2 border-b border-green-200 pb-2">
        <h3 className="font-bold text-green-800">
          {UI_TEXT.TITLES.ROUTE_RESULT}
        </h3>
        <div className="flex items-center gap-1.5 flex-wrap justify-end">
          {safetyScore !== undefined && (
            <span
              className={`text-[11px] px-2 py-0.5 rounded-full border font-medium flex items-center gap-1 ${
                safetyScore >= 75
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                  : safetyScore >= 50
                    ? 'bg-amber-50 border-amber-300 text-amber-800'
                    : 'bg-red-50 border-red-300 text-red-800'
              }`}
            >
              <ShieldCheck size={11} />
              安全性 {safetyScore}
            </span>
          )}
          {actualCyclewayPct !== undefined && (
            <span
              className={`text-[11px] px-2 py-0.5 rounded-full border font-medium ${
                targetCyclewayRatio > 0
                  ? cyclewayTargetMet
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                    : 'bg-amber-50 border-amber-300 text-amber-800'
                  : 'bg-blue-50 border-blue-200 text-blue-800'
              }`}
            >
              自転車快適道 {actualCyclewayPct}%
              {targetCyclewayRatio > 0
                ? cyclewayTargetMet
                  ? ` (目標${targetCyclewayRatio}%達成)`
                  : ` / 目標${targetCyclewayRatio}%`
                : ''}
            </span>
          )}
          <span className="text-[11px] px-2 py-0.5 rounded-full bg-white border border-green-200 text-green-800 flex items-center gap-1">
            {elevationLoading ? (
              <>
                <Loader2 size={11} className="animate-spin" /> 標高精密化中
              </>
            ) : (
              <>
                <Mountain size={11} />
                {ELEVATION_SOURCE_LABELS[routeData.summary.elevation_source]}
              </>
            )}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <div>
          <p className="text-[11px] text-gray-600 font-bold uppercase">
            {UI_TEXT.LABELS.TOTAL_DISTANCE}
          </p>
          <p className="text-lg font-mono font-bold text-gray-900">
            {(routeData.summary.total_distance_m / 1000).toFixed(2)}{' '}
            <span className="text-xs font-normal text-gray-700">km</span>
          </p>
        </div>
        <div>
          <p className="text-[11px] text-gray-600 font-bold uppercase">
            {UI_TEXT.LABELS.EST_TIME}
          </p>
          <p className="text-lg font-mono font-bold text-gray-900 flex items-center gap-1">
            <Clock size={14} className="text-gray-600" />
            {Math.floor(routeData.summary.estimated_moving_time_s / 60)}{' '}
            <span className="text-xs font-normal text-gray-700">min</span>
          </p>
        </div>
        <div>
          <p className="text-[11px] text-gray-600 font-bold uppercase">
            {UI_TEXT.LABELS.ELEVATION_GAIN}
          </p>
          <p className="text-lg font-mono font-bold text-gray-900">
            {routeData.summary.total_elevation_gain_m}{' '}
            <span className="text-xs font-normal text-gray-700">m</span>
          </p>
        </div>
      </div>

      {routeData.summary.road_breakdown && (
        <div className="bg-white rounded border border-green-200 px-2.5 py-2 text-[11px] flex flex-wrap items-center gap-1.5">
          <span className="font-semibold text-gray-600 mr-0.5">道路内訳:</span>
          <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-800 font-medium">
            専用道・レーン{' '}
            {routeData.summary.road_breakdown.dedicated_cycleway_pct}%
          </span>
          <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 font-medium">
            静穏道 {routeData.summary.road_breakdown.quiet_road_pct}%
          </span>
          <span className="px-1.5 py-0.5 rounded bg-gray-100 text-gray-700">
            幹線道 {routeData.summary.road_breakdown.arterial_road_pct}%
          </span>
          {routeData.summary.road_breakdown.steps_count > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-medium">
              階段 {routeData.summary.road_breakdown.steps_count}箇所
            </span>
          )}
        </div>
      )}

      {routeData.elevationProfile.length >= 2 ? (
        <ElevationChart profile={routeData.elevationProfile} />
      ) : elevationLoading ? (
        <div className="bg-white rounded border border-green-200 p-3 flex items-center gap-2 text-xs text-gray-600">
          <Loader2 size={14} className="animate-spin text-blue-600" />
          {UI_TEXT.MESSAGES.REFINING_ELEVATION}
        </div>
      ) : elevationError ? (
        <div className="bg-amber-50 rounded border border-amber-200 p-2.5 text-xs text-amber-800">
          {elevationError}
        </div>
      ) : null}

      {routeData.alternatives.length > 0 && onSelectAlternative && (
        <div className="bg-white rounded border border-green-200 p-2.5 space-y-1.5">
          <div className="text-xs font-semibold text-gray-700">
            代替ルート候補
          </div>
          <div className="flex flex-wrap gap-1.5">
            {routeData.alternatives.map((alt, idx) => (
              <button
                key={`${idx}_${alt.summary.total_distance_m}`}
                type="button"
                onClick={() => onSelectAlternative(idx)}
                className="text-xs px-2.5 py-1 rounded border border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100 transition-colors"
              >
                候補 {idx + 1}:{' '}
                {(alt.summary.total_distance_m / 1000).toFixed(1)}km / ↑
                {alt.summary.total_elevation_gain_m}m
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="mt-3 border-t border-green-200 pt-3">
        <div className="flex items-center justify-between mb-2">
          <h4 className="font-semibold text-green-800 text-sm flex items-center gap-1">
            <MapPin size={14} /> {UI_TEXT.TITLES.RECOMMENDED_SPOTS}
          </h4>
          {routeData.spotProvider === 'mock' && (
            <span className="text-[10px] bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded font-medium">
              Mock Mode
            </span>
          )}
        </div>

        {spotsLoading ? (
          <div className="flex items-center gap-2 text-xs text-gray-600 py-3">
            <Loader2 size={14} className="animate-spin text-blue-600" />
            {UI_TEXT.MESSAGES.LOADING_SPOTS}
          </div>
        ) : spotsError ? (
          <div
            role="status"
            className="p-2.5 bg-amber-50 border border-amber-200 text-amber-800 rounded text-xs"
          >
            {spotsError}
          </div>
        ) : routeData.stops.length > 0 ? (
          <ul className="space-y-2">
            {routeData.stops.map((stop) => (
              <li
                key={stop.id}
                className="bg-white p-2.5 rounded border border-gray-100 text-sm shadow-sm cursor-pointer hover:bg-blue-50 transition-colors"
                onClick={() => onSpotClick(stop)}
              >
                <div className="flex justify-between items-start gap-2">
                  <div className="font-bold text-gray-800">{stop.name}</div>
                  {stop.google_maps_uri && (
                    <a
                      href={stop.google_maps_uri}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="text-gray-400 hover:text-blue-600 shrink-0"
                      title="Google Maps で開く"
                    >
                      <ExternalLink size={14} />
                    </a>
                  )}
                </div>
                <div className="flex flex-wrap items-center justify-between text-xs text-gray-500 mt-1.5 gap-1">
                  <div className="flex items-center gap-1.5">
                    <span className="bg-blue-100 text-blue-800 px-1.5 py-0.5 rounded">
                      {CATEGORY_LABELS[stop.category]}
                    </span>
                    <span>
                      {(stop.distance_from_start_m / 1000).toFixed(1)}km地点
                    </span>
                    <span className="text-gray-400">
                      (逸脱 {stop.detour_distance_m}m)
                    </span>
                  </div>
                  <span className="flex items-center gap-0.5 text-orange-500 font-bold">
                    ★ {stop.rating.toFixed(1)}
                    <span className="text-gray-400 font-normal">
                      ({stop.user_rating_count})
                    </span>
                  </span>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-gray-500 italic">
            {UI_TEXT.MESSAGES.NO_SPOTS_FOUND}
          </p>
        )}
      </div>
    </div>
  );
};
