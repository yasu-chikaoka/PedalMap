import { Coordinate } from '../shared/coordinate.js';

export class TileCoordinate {
  private constructor(
    public readonly z: number,
    public readonly x: number,
    public readonly y: number,
    public readonly pixelX: number,
    public readonly pixelY: number,
  ) {}

  static fromCoordinate(coord: Coordinate, zoom = 15): TileCoordinate {
    const latRad = (coord.lat * Math.PI) / 180;
    const n = 2 ** zoom;
    const xFloat = ((coord.lon + 180) / 360) * n;
    const yFloat = ((1 - Math.asinh(Math.tan(latRad)) / Math.PI) / 2) * n;

    const x = Math.floor(xFloat);
    const y = Math.floor(yFloat);
    const pixelX = Math.max(0, Math.min(255, Math.floor((xFloat - x) * 256)));
    const pixelY = Math.max(0, Math.min(255, Math.floor((yFloat - y) * 256)));

    return new TileCoordinate(zoom, x, y, pixelX, pixelY);
  }

  get tileKey(): string {
    return `${this.z}/${this.x}/${this.y}`;
  }

  get pixelIndex(): number {
    return this.pixelY * 256 + this.pixelX;
  }
}
