import { ValidationDomainError } from '../shared/errors.js';

export type BikeType = 'road' | 'hybrid' | 'cross' | 'mountain';
export type HillPreference = 'flat' | 'balanced' | 'hilly';
export type RoadPreference = 'cycleway' | 'balanced' | 'direct';

export interface RoutePreferencesProps {
  targetDistanceKm: number;
  targetElevationGainM: number;
  bikeType: BikeType;
  hillPreference: HillPreference;
  roadPreference?: RoadPreference;
  isLoop: boolean;
}

export class RoutePreferences {
  private constructor(
    public readonly targetDistanceKm: number,
    public readonly targetElevationGainM: number,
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
    return new RoutePreferences(
      props.targetDistanceKm,
      props.targetElevationGainM,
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

  get requiresOptimization(): boolean {
    return this.hasDistanceTarget || this.hasElevationTarget || this.isLoop;
  }

  isSatisfiedBy(
    actualDistanceMeters: number,
    actualElevationGainM: number,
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
    }

    return true;
  }
}
