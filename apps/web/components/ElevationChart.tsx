'use client';

import { useMemo, useState } from 'react';
import type { ElevationPoint } from '@/types';

interface ElevationChartProps {
  profile: ElevationPoint[];
}

export const ElevationChart = ({ profile }: ElevationChartProps) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const chart = useMemo(() => {
    if (profile.length < 2) {
      return null;
    }

    const width = 320;
    const height = 110;
    const padX = 8;
    const padY = 12;
    const innerW = width - padX * 2;
    const innerH = height - padY * 2;

    const maxDist = Math.max(1, profile[profile.length - 1]!.distance_m);
    let minElev = Number.POSITIVE_INFINITY;
    let maxElev = Number.NEGATIVE_INFINITY;
    for (const p of profile) {
      if (p.elevation_m < minElev) minElev = p.elevation_m;
      if (p.elevation_m > maxElev) maxElev = p.elevation_m;
    }
    const elevSpan = Math.max(10, maxElev - minElev);

    const points = profile.map((p) => {
      const x = padX + (p.distance_m / maxDist) * innerW;
      const y = padY + innerH - ((p.elevation_m - minElev) / elevSpan) * innerH;
      return { x, y, raw: p };
    });

    const linePath = points
      .map(
        (pt, i) =>
          `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`,
      )
      .join(' ');

    const areaPath = `${linePath} L ${points[points.length - 1]!.x.toFixed(1)} ${(padY + innerH).toFixed(1)} L ${points[0]!.x.toFixed(1)} ${(padY + innerH).toFixed(1)} Z`;

    return {
      width,
      height,
      points,
      linePath,
      areaPath,
      minElev,
      maxElev,
      maxDist,
    };
  }, [profile]);

  if (!chart) {
    return null;
  }

  const hovered = hoverIdx !== null ? chart.points[hoverIdx] : null;

  return (
    <div className="bg-white rounded border border-green-200 p-2.5">
      <div className="flex justify-between items-center text-xs text-gray-600 mb-1">
        <span className="font-semibold text-gray-700">標高プロファイル</span>
        <span>
          {hovered ? (
            <span className="font-mono text-blue-700 font-semibold">
              {(hovered.raw.distance_m / 1000).toFixed(1)} km /{' '}
              {Math.round(hovered.raw.elevation_m) || 0} m (
              {hovered.raw.grade_pct > 0 ? '+' : ''}
              {hovered.raw.grade_pct}%)
            </span>
          ) : (
            <span className="font-mono">
              {Math.round(chart.minElev) || 0}m 〜{' '}
              {Math.round(chart.maxElev) || 0}m
            </span>
          )}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${chart.width} ${chart.height}`}
        className="w-full h-24 overflow-visible"
        role="img"
        aria-label="標高プロファイルグラフ"
        onMouseLeave={() => setHoverIdx(null)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const ratio = Math.max(
            0,
            Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)),
          );
          const idx = Math.round(ratio * (chart.points.length - 1));
          setHoverIdx(idx);
        }}
      >
        <path d={chart.areaPath} fill="rgba(37, 99, 235, 0.14)" />
        <path
          d={chart.linePath}
          fill="none"
          stroke="#2563eb"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        {hovered && (
          <>
            <line
              x1={hovered.x}
              y1={8}
              x2={hovered.x}
              y2={chart.height - 8}
              stroke="#93c5fd"
              strokeDasharray="3 2"
            />
            <circle cx={hovered.x} cy={hovered.y} r="3.5" fill="#1d4ed8" />
          </>
        )}
      </svg>
    </div>
  );
};
