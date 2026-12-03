/**
 * The place index: places by kind in a grid of cells, so a choice looks only at the places near the agent.
 * Places do not move, so every thread builds the same index once from the places table.
 */
import { NEEDS } from './needs';
import type { SimState } from './state';

/** Cell side in metres. */
export const CELL = 500;

export class PlaceIndex {
  /** Cells per side. */
  readonly cells: number;
  private readonly half: number;
  /** Per kind: the first item of each cell (cells * cells + 1 entries), and the place ids, cell by cell. */
  private readonly start: Int32Array[] = [];
  private readonly items: Int32Array[] = [];

  constructor(state: SimState) {
    this.cells = Math.ceil(state.size / CELL);
    this.half = state.size / 2;
    const p = state.places, n = this.cells * this.cells;
    for (let k = 0; k < NEEDS; k++) {
      const count = new Int32Array(n + 1);
      for (let j = 0; j < state.placeCount; j++) if (p.kind[j] === k) count[this.cellOf(p.x[j]!, p.z[j]!) + 1]!++;
      for (let c = 0; c < n; c++) count[c + 1]! += count[c]!;
      const fill = count.slice(0, n);
      const items = new Int32Array(count[n]!);
      // Place ids in increasing order within each cell: the scan order, and so every choice, is fixed.
      for (let j = 0; j < state.placeCount; j++) if (p.kind[j] === k) items[fill[this.cellOf(p.x[j]!, p.z[j]!)]!++] = j;
      this.start.push(count);
      this.items.push(items);
    }
  }

  /** The cell holding (x, z); positions outside the map fall into its edge cells. */
  cellOf(x: number, z: number): number {
    const cx = Math.min(this.cells - 1, Math.max(0, Math.floor((x + this.half) / CELL)));
    const cz = Math.min(this.cells - 1, Math.max(0, Math.floor((z + this.half) / CELL)));
    return cz * this.cells + cx;
  }

  /**
   * Calls `visit` for every place of kind `k` in the cells within `radius` of (x, z): a square of cells, row by
   * row, ids in increasing order within a cell. Places in the corners may lie farther than `radius`.
   */
  near(k: number, x: number, z: number, radius: number, visit: (j: number) => void): void {
    const r = Math.ceil(radius / CELL);
    const cx = Math.min(this.cells - 1, Math.max(0, Math.floor((x + this.half) / CELL)));
    const cz = Math.min(this.cells - 1, Math.max(0, Math.floor((z + this.half) / CELL)));
    const start = this.start[k]!, items = this.items[k]!;
    for (let z0 = Math.max(0, cz - r), z1 = Math.min(this.cells - 1, cz + r), iz = z0; iz <= z1; iz++) {
      const row = iz * this.cells;
      for (let ix = Math.max(0, cx - r), x1 = Math.min(this.cells - 1, cx + r); ix <= x1; ix++) {
        const c = row + ix;
        for (let s = start[c]!, e = start[c + 1]!; s < e; s++) visit(items[s]!);
      }
    }
  }
}
