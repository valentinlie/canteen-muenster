/**
 * The data model the UI works with, shared by every menu source.
 *
 * It started out as the shape of the OpenMensa API v2 and stayed that way when
 * the FIEGE canteen was added: `@/services/fiege` scrapes a very different
 * source and maps it onto these types, so components, grouping and the notes
 * parser stay source-agnostic.
 */

/**
 * Price tiers for one meal. `null` means the source doesn't publish that tier.
 *
 * The UI surfaces two of them (see `@/settings/priceCategory`); sources that
 * name their tiers differently map onto the same two slots and override the
 * labels via `Canteen.priceLabels`.
 */
export interface Prices {
  students: number | null;
  employees: number | null;
  pupils: number | null;
  others: number | null;
}

export interface Meal {
  /** Unique within a day's meal list; used as the React key. */
  id: number;
  name: string;
  category: string;
  prices: Prices;
  /** Free-form notes: allergens, additives, diet keywords, eco info. */
  notes: string[];
}

export interface Day {
  date: string; // ISO date, e.g. "2026-06-05"
  closed: boolean;
}

/** Raised for any failed menu request so the UI can show a clean error state. */
export class MenuError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "MenuError";
  }
}

/**
 * Signals that the caller's `AbortSignal` fired. Named so the `AbortError`
 * checks around `fetch` treat it like a natively aborted request.
 */
export class AbortError extends Error {
  constructor() {
    super("Aborted");
    this.name = "AbortError";
  }
}

/** Throw `AbortError` if the caller has since aborted. */
export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new AbortError();
}
