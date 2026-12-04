import { ValidationDomainError } from '../shared/errors.js';

export type BikeType = 'road' | 'hybrid' | 'cross' | 'mountain';
export type HillPreference = 'flat' | 'balanced' | 'hilly';
export type RoadPreference = 'cycleway' | 'balanced' | 'direct';

export interface RoutePreferencesProps {
  targetDistanceKm: number;
  targetElevationGainM: number;
  targetCyclewayRatioPct?: number;
  bikeType: BikeType;
  hillPreference: HillPreference;
  roadPreference?: RoadPreference;
  isLoop: boolean;
}

export class RoutePreferences {
  private constructor(
    public readonly targetDistanceKm: number,
    public readonly targetElevationGainM: number,
    public readonly targetCyclewayRatioPct: number,
    public readonly bikeType: BikeType,
    public readonly hillPreference: HillPreference,
    public readonly roadPreference: RoadPreference,
    public readonly isLoop: boolean,
  ) {}

  static create(props: RoutePreferencesProps): RoutePreferences {
    if (
      !Number.isFinite(props.targetDistanceKm) ||
      props.targetDistanceKm < 0 ||
      props.targetDistanceKm > 300
    ) {
      throw new ValidationDomainError(
        `Invalid targetDistanceKm: ${props.targetDistanceKm}`,
      );
    }
    if (
      !Number.isFinite(props.targetElevationGainM) ||
      props.targetElevationGainM < 0 ||
      props.targetElevationGainM > 6000
    ) {
      throw new ValidationDomainError(
        `Invalid targetElevationGainM: ${props.targetElevationGainM}`,
      );
    }
    const targetCyclewayRatioPct = props.targetCyclewayRatioPct ?? 0;
    if (
      !Number.isFinite(targetCyclewayRatioPct) ||
      targetCyclewayRatioPct < 0 ||
      targetCyclewayRatioPct > 100
    ) {
      throw new ValidationDomainError(
        `Invalid targetCyclewayRatioPct: ${targetCyclewayRatioPct}`,
      );
    }
    return new RoutePreferences(
      props.targetDistanceKm,
      props.targetElevationGainM,
      targetCyclewayRatioPct,
      props.bikeType,
      props.hillPreference,
      props.roadPreference ?? 'cycleway',
      props.isLoop,
    );
  }

  get hasDistanceTarget(): boolean {
    return this.targetDistanceKm > 0;
  }

  get hasElevationTarget(): boolean {
    return this.targetElevationGainM > 0;
  }

  get hasCyclewayRatioTarget(): boolean {
    return this.targetCyclewayRatioPct > 0;
  }

  get requiresOptimization(): boolean {
    return (
      this.hasDistanceTarget ||
      this.hasElevationTarget ||
      this.hasCyclewayRatioTarget ||
      this.hillPreference === 'flat' ||
      this.hillPreference === 'hilly' ||
      this.isLoop
    );
  }

  isSatisfiedBy(
    actualDistanceMeters: number,
    actualElevationGainM: number,
    actualCyclewayRatioPct?: number,
  ): boolean {
    if (this.isLoop && actualDistanceMeters < 1000) {
      return false;
    }

    if (this.hasDistanceTarget) {
      const actualKm = actualDistanceMeters / 1000;
      const distanceErrorRatio =
        Math.abs(actualKm - this.targetDistanceKm) /
        Math.max(this.targetDistanceKm, 1);
      if (distanceErrorRatio > 0.1) {
        return false;
      }
    }

    if (this.hasElevationTarget) {
      const elevationDiff = Math.abs(
        actualElevationGainM - this.targetElevationGainM,
      );
      const tolerance = Math.max(50, this.targetElevationGainM * 0.15);
      if (elevationDiff > tolerance) {
        return false;
      }
    } else if (this.hillPreference === 'flat') {
      const km = Math.max(1, actualDistanceMeters / 1000);
      if (actualElevationGainM > Math.max(40, km * 3.5)) {
        return false;
      }
    } else if (this.hillPreference === 'hilly') {
      const km = Math.max(1, actualDistanceMeters / 1000);
      if (actualElevationGainM < Math.max(150, km * 12)) {
        return false;
      }
    }

    if (this.hasCyclewayRatioTarget) {
      if (
        actualCyclewayRatioPct === undefined ||
        Math.abs(actualCyclewayRatioPct - this.targetCyclewayRatioPct) > 8
      ) {
        return false;
      }
    }

    return true;
  }
}
