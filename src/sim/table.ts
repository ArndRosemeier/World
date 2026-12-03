/**
 * Tables: the simulation's state as columns of typed arrays (structure of arrays) in one buffer per table.
 *
 * A table's buffer is a SharedArrayBuffer wherever the simulation runs on several threads: the thinkers read the
 * same memory the commit writes, and the view draws from it, without copying. A schema names each column and its
 * element type (and how many elements each row holds, for small fixed arrays such as an agent's needs).
 *
 * The views come in two flavours: `Frozen` (read-only by type: what the think phase and the view get) and the
 * mutable views, which only the commit and the genesis reach (`mutable` in state.ts).
 */

export type ColumnType = 'f64' | 'f32' | 'i32' | 'u32' | 'u16' | 'u8';

interface ArrayTypes {
  f64: Float64Array;
  f32: Float32Array;
  i32: Int32Array;
  u32: Uint32Array;
  u16: Uint16Array;
  u8: Uint8Array;
}

const CTORS = { f64: Float64Array, f32: Float32Array, i32: Int32Array, u32: Uint32Array, u16: Uint16Array, u8: Uint8Array } as const;
const BYTES: Record<ColumnType, number> = { f64: 8, f32: 4, i32: 4, u32: 4, u16: 2, u8: 1 };

/** A column: its element type, or its element type and how many elements each row holds. */
export type Column = ColumnType | readonly [ColumnType, number];
export type Schema = Readonly<Record<string, Column>>;

type TypeOf<C> = C extends ColumnType ? C : C extends readonly [infer T, number] ? T : never;
type ArrayOf<C> = TypeOf<C> extends keyof ArrayTypes ? ArrayTypes[TypeOf<C>] : never;

/** The mutable columns of a table. */
export type Columns<S extends Schema> = { readonly [K in keyof S]: ArrayOf<S[K]> };
/** The read-only columns of a table: what everything but the commit sees. */
export type Frozen<S extends Schema> = { readonly [K in keyof S]: ArrayLike<number> };

function typeOf(c: Column): ColumnType {
  return typeof c === 'string' ? c : c[0];
}
function widthOf(c: Column): number {
  return typeof c === 'string' ? 1 : c[1];
}

/** Bytes a table of `rows` rows takes: every column starts on an 8-byte boundary, and the total is a multiple of 8. */
export function tableBytes(schema: Schema, rows: number): number {
  let bytes = 0;
  for (const c of Object.values(schema)) bytes += Math.ceil((BYTES[typeOf(c)] * widthOf(c) * rows) / 8) * 8;
  return Math.max(8, bytes);
}

/** The columns of a table over an existing buffer (the same layout on every thread). */
export function columns<S extends Schema>(schema: S, buffer: ArrayBufferLike, rows: number): Columns<S> {
  if (buffer.byteLength !== tableBytes(schema, rows)) throw new Error(`table: buffer of ${buffer.byteLength} bytes does not hold ${rows} rows of this schema (${tableBytes(schema, rows)} bytes)`);
  const out: Record<string, ArrayLike<number>> = {};
  let offset = 0;
  for (const [name, c] of Object.entries(schema)) {
    const t = typeOf(c), n = widthOf(c) * rows;
    out[name] = new (CTORS[t] as unknown as new (b: ArrayBufferLike, o: number, n: number) => ArrayLike<number>)(buffer, offset, n);
    offset += Math.ceil((BYTES[t] * n) / 8) * 8;
  }
  return out as Columns<S>;
}

/**
 * A zeroed buffer of `bytes` bytes: shared when threads will read it, plain otherwise (tests, one-thread runs). The
 * one place the simulation's buffers are made.
 */
export function newBuffer(bytes: number, shared: boolean): ArrayBufferLike {
  return shared ? new SharedArrayBuffer(bytes) : new ArrayBuffer(bytes);
}

/** A buffer for a new table of `rows` rows. */
export function allocateTable(schema: Schema, rows: number, shared: boolean): ArrayBufferLike {
  return newBuffer(tableBytes(schema, rows), shared);
}
