import AsyncStorage from "@react-native-async-storage/async-storage";

import {
  readCachedDays,
  readCachedMeals,
  resetMenuCacheMemory,
  saveCachedDays,
  saveCachedMeals,
} from "./menuCache";
import type { Meal } from "./types";

const meal = (id: number): Meal => ({
  id,
  name: `Gericht ${id}`,
  category: "Hauptgericht",
  prices: { students: 3, employees: 5, pupils: null, others: null },
  notes: [],
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(async () => {
  await AsyncStorage.clear();
  resetMenuCacheMemory();
});

it("round-trips days and meals through storage", async () => {
  await saveCachedDays(1, [{ date: "2026-12-04", closed: false }]);
  await saveCachedMeals(1, "2026-12-04", [meal(1)]);
  await flush();
  resetMenuCacheMemory(); // simulate an app restart

  expect(await readCachedDays(1, "2026-12-01")).toEqual([
    { date: "2026-12-04", closed: false },
  ]);
  expect(await readCachedMeals(1, "2026-12-04")).toEqual([meal(1)]);
  expect(await readCachedMeals(2, "2026-12-04")).toBeNull();
});

it("filters past days and prunes meals of days that dropped out", async () => {
  await saveCachedDays(1, [
    { date: "2026-12-03", closed: false },
    { date: "2026-12-04", closed: false },
  ]);
  await saveCachedMeals(1, "2026-12-03", [meal(1)]);
  await saveCachedMeals(1, "2026-12-04", [meal(2)]);

  expect(await readCachedDays(1, "2026-12-04")).toHaveLength(1);

  await saveCachedDays(1, [{ date: "2026-12-04", closed: false }]);
  expect(await readCachedMeals(1, "2026-12-03")).toBeNull();
  expect(await readCachedMeals(1, "2026-12-04")).toEqual([meal(2)]);
});

it("ignores a corrupt entry", async () => {
  await AsyncStorage.setItem("@mensa/menu-cache/1", "{not json");
  expect(await readCachedDays(1, "2026-01-01")).toEqual([]);
});
