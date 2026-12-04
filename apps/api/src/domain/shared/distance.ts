import { ValidationDomainError } from './errors.js';

export class Distance {
  private constructor(private readonly _meters: number) {}

  static fromMeters(meters: number): Distance {
    if (!Number.isFinite(meters) || meters < 0) {
      throw new ValidationDomainError(`Invalid distance in meters: ${meters}`);
    }
    return new Distance(meters);
  }

  static fromKilometers(kilometers: number): Distance {
    return Distance.fromMeters(kilometers * 1000);
  }

  static zero(): Distance {
    return new Distance(0);
  }

  get meters(): number {
    return this._meters;
  }

  get kilometers(): number {
    return this._meters / 1000;
  }

  add(other: Distance): Distance {
    return new Distance(this._meters + other._meters);
  }

  isLessThan(other: Distance): boolean {
    return this._meters < other._meters;
  }
}
