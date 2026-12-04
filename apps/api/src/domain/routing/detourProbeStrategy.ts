import { Coordinate } from '../shared/coordinate.js';

export interface ProbeCandidate {
  readonly id: string;
  readonly anchorPoint: Coordinate;
  readonly waypoints: readonly Coordinate[];
  readonly kind: 'loop' | 'one_way_single' | 'one_way_arc';
}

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
    const effectiveTargetKm =
      targetDistanceKm > 0 ? targetDistanceKm : Math.max(15, straightKm * 1.4);

    // When it's a loop OR target distance is much longer than start->end straight distance,
    // probe all 360 degrees (12 bearings x 2 radii) so hills in ANY direction are discovered.
    if (isLoop || effectiveTargetKm > Math.max(4, straightKm * 2.0)) {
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

        probes.push({
          id: `loop_${factor}_${i}`,
          anchorPoint: anchor,
          waypoints: [...fixedWaypoints, p1, p2],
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
    const segStart = start;
    const segEnd = fixedWaypoints.length > 0 ? fixedWaypoints[0]! : end;
    const straightKm = Math.max(0.5, segStart.distanceTo(segEnd).kilometers);
    const surplusKm = Math.max(2, targetDistanceKm - straightKm);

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
      const heightKm = Math.max(1, surplusKm * factor);
      for (const side of sides) {
        for (const shift of alongShifts) {
          const eastKm =
            side * perpEast * heightKm + shift * fwdEast * straightKm;
          const northKm =
            side * perpNorth * heightKm + shift * fwdNorth * straightKm;
          const via = mid.offsetByKm(eastKm, northKm);
          probes.push({
            id: `oneway_${factor}_${side}_${shift}`,
            anchorPoint: via,
            waypoints: [via, ...fixedWaypoints],
            kind: 'one_way_single',
          });
        }
      }
    }

    return probes;
  }
}
