/**
 * Offline copy of the last menu each canteen served, so a flaky connection in
 * the canteen shows the last known menu instead of an error.
 *
 * One AsyncStorage entry per canteen holds its days and the meals of those
 * days. Saving the days prunes meals for dates that dropped out of the list, so
 * an entry never grows beyond the canteen's published horizon.
 */

import AsyncStorage from "@react-native-async-storage/async-storage";

import type { Day, Meal } from "./types";

interface CachedMenu {
  days: Day[];
  /** ISO date → meals. */
  meals: Record<string, Meal[]>;
}

const keyFor = (canteenId: number) => `@mensa/menu-cache/${canteenId}`;

/**
 * Each canteen's entry is read from storage once and then shared, so concurrent
 * days/meals writes mutate the same object instead of overwriting each other.
 */
const entries = new Map<number, Promise<CachedMenu>>();

function parse(raw: string | null): CachedMenu {
  try {
    const value = raw ? JSON.parse(raw) : null;
    if (
      Array.isArray(value?.days) &&
      value.meals &&
      typeof value.meals === "object"
    ) {
      return value;
    }
  } catch {
    // Corrupt entry — start over.
  }
  return { days: [], meals: {} };
}

function entry(canteenId: number): Promise<CachedMenu> {
  let cached = entries.get(canteenId);
  if (!cached) {
    cached = AsyncStorage.getItem(keyFor(canteenId))
      .catch(() => null)
      .then(parse);
    entries.set(canteenId, cached);
  }
  return cached;
}

function persist(canteenId: number, menu: CachedMenu): void {
  AsyncStorage.setItem(keyFor(canteenId), JSON.stringify(menu)).catch(() => {
    // Caching is best-effort; the live data is already on screen.
  });
}

/** Cached days from `fromDate` (ISO) on; past days are useless offline. */
export async function readCachedDays(
  canteenId: number,
  fromDate: string,
): Promise<Day[]> {
  return (await entry(canteenId)).days.filter((d) => d.date >= fromDate);
}

/** Cached meals for a date, or null if that day was never loaded. */
export async function readCachedMeals(
  canteenId: number,
  date: string,
): Promise<Meal[] | null> {
  return (await entry(canteenId)).meals[date] ?? null;
}

export async function saveCachedDays(
  canteenId: number,
  days: Day[],
): Promise<void> {
  const menu = await entry(canteenId);
  menu.days = days;
  const dates = new Set(days.map((d) => d.date));
  for (const date of Object.keys(menu.meals)) {
    if (!dates.has(date)) delete menu.meals[date];
  }
  persist(canteenId, menu);
}

export async function saveCachedMeals(
  canteenId: number,
  date: string,
  meals: Meal[],
): Promise<void> {
  const menu = await entry(canteenId);
  menu.meals[date] = meals;
  persist(canteenId, menu);
}

/** Test hook: forget the in-memory copies so the next read hits storage. */
export function resetMenuCacheMemory(): void {
  entries.clear();
}
