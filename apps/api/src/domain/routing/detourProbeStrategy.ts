import { Coordinate } from '../shared/coordinate.js';

export interface ProbeCandidate {
  readonly id: string;
  readonly anchorPoint: Coordinate;
  readonly waypoints: readonly Coordinate[];
  readonly kind: 'loop' | 'one_way_single' | 'one_way_arc';
}

const MAX_TOTAL_WAYPOINTS = 10;

export class DetourProbeStrategy {
  generateProbes(
    start: Coordinate,
    end: Coordinate,
    fixedWaypoints: readonly Coordinate[],
    targetDistanceKm: number,
    isLoopRequested: boolean,
  ): ProbeCandidate[] {
    const straightKm = start.distanceTo(end).kilometers;
    const isLoop = isLoopRequested || straightKm < 0.2;

    // Avoid inflating short point-to-point trips to 15km when no target distance was requested
    const effectiveTargetKm =
      targetDistanceKm > 0
        ? targetDistanceKm
        : isLoop
          ? 15
          : Math.max(2, straightKm * 1.4);

    // When it's a loop OR an explicit target distance is much longer than start->end straight distance,
    // probe all 360 degrees (12 bearings x 2 radii) so hills in ANY direction are discovered.
    if (
      isLoop ||
      (targetDistanceKm > 0 &&
        effectiveTargetKm > Math.max(4, straightKm * 2.0))
    ) {
      const center = Coordinate.create(
        (start.lat + end.lat) / 2,
        (start.lon + end.lon) / 2,
      );
      return this.generateRadialArcProbes(
        center,
        fixedWaypoints,
        effectiveTargetKm,
      );
    }

    return this.generateOneWayProbes(
      start,
      end,
      fixedWaypoints,
      effectiveTargetKm,
    );
  }

  private generateRadialArcProbes(
    center: Coordinate,
    fixedWaypoints: readonly Coordinate[],
    targetDistanceKm: number,
  ): ProbeCandidate[] {
    const availableSlots = Math.max(
      0,
      MAX_TOTAL_WAYPOINTS - fixedWaypoints.length,
    );
    if (availableSlots === 0) {
      return [];
    }

    const radiusFactors = [0.22, 0.32];
    const bearingsCount = 12;
    const probes: ProbeCandidate[] = [];

    for (const factor of radiusFactors) {
      const radiusKm = Math.max(1.5, targetDistanceKm * factor);
      for (let i = 0; i < bearingsCount; i++) {
        const angleRad = (i * 2 * Math.PI) / bearingsCount;
        const spreadRad = Math.PI / 6; // 30 deg arc to form a smooth loop without out-and-back

        const p1 = center.offsetByKm(
          Math.cos(angleRad - spreadRad) * radiusKm,
          Math.sin(angleRad - spreadRad) * radiusKm,
        );
        const p2 = center.offsetByKm(
          Math.cos(angleRad + spreadRad) * radiusKm,
          Math.sin(angleRad + spreadRad) * radiusKm,
        );
        const anchor = center.offsetByKm(
          Math.cos(angleRad) * radiusKm,
          Math.sin(angleRad) * radiusKm,
        );

        const extraWaypoints = availableSlots >= 2 ? [p1, p2] : [anchor];
        probes.push({
          id: `loop_${factor}_${i}`,
          anchorPoint: anchor,
          waypoints: [...fixedWaypoints, ...extraWaypoints],
          kind: 'loop',
        });
      }
    }

    return probes;
  }

  private generateOneWayProbes(
    start: Coordinate,
    end: Coordinate,
    fixedWaypoints: readonly Coordinate[],
    targetDistanceKm: number,
  ): ProbeCandidate[] {
    if (fixedWaypoints.length >= MAX_TOTAL_WAYPOINTS) {
      return [];
    }

    // Choose the longest leg among [start, ...fixedWaypoints, end] for detour insertion
    const chain: Coordinate[] = [start, ...fixedWaypoints, end];
    let longestLegIdx = 0;
    let longestLegKm = 0;
    let totalChainKm = 0;

    for (let i = 0; i < chain.length - 1; i++) {
      const d = chain[i]!.distanceTo(chain[i + 1]!).kilometers;
      totalChainKm += d;
      if (d > longestLegKm) {
        longestLegKm = d;
        longestLegIdx = i;
      }
    }

    const segStart = chain[longestLegIdx]!;
    const segEnd = chain[longestLegIdx + 1]!;
    const straightKm = Math.max(0.5, longestLegKm);
    const surplusKm = Math.max(
      Math.min(2, straightKm * 0.6),
      targetDistanceKm - totalChainKm,
    );

    const mid = Coordinate.create(
      (segStart.lat + segEnd.lat) / 2,
      (segStart.lon + segEnd.lon) / 2,
    );

    const dxKm =
      (segEnd.lon - segStart.lon) *
      111.32 *
      Math.cos((mid.lat * Math.PI) / 180);
    const dyKm = (segEnd.lat - segStart.lat) * 111.32;
    const len = Math.max(0.001, Math.hypot(dxKm, dyKm));
    const perpEast = -dyKm / len;
    const perpNorth = dxKm / len;
    const fwdEast = dxKm / len;
    const fwdNorth = dyKm / len;

    const offsetFactors = [0.25, 0.4, 0.55];
    const sides = [-1, 1] as const;
    const alongShifts = [-0.2, 0, 0.2];
    const probes: ProbeCandidate[] = [];

    for (const factor of offsetFactors) {
      const heightKm = Math.max(0.4, surplusKm * factor);
      for (const side of sides) {
        for (const shift of alongShifts) {
          const eastKm =
            side * perpEast * heightKm + shift * fwdEast * straightKm;
          const northKm =
            side * perpNorth * heightKm + shift * fwdNorth * straightKm;
          const via = mid.offsetByKm(eastKm, northKm);
          const waypoints = [
            ...fixedWaypoints.slice(0, longestLegIdx),
            via,
            ...fixedWaypoints.slice(longestLegIdx),
          ];
          probes.push({
            id: `oneway_${factor}_${side}_${shift}`,
            anchorPoint: via,
            waypoints,
            kind: 'one_way_single',
          });
        }
      }
    }

    return probes;
  }
}
