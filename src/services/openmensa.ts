/**
 * Thin client for the OpenMensa API v2 — the source behind the Studierendenwerk
 * canteens.
 *
 * Docs: https://docs.openmensa.org/api/v2/
 * Base: https://openmensa.org/api/v2
 *
 * We only need two endpoints:
 *   - GET /canteens/{id}/days            → which days have a menu
 *   - GET /canteens/{id}/days/{date}/meals → the meals for one day
 */

import { MenuError, type Day, type Meal } from "./types";

const BASE_URL = "https://openmensa.org/api/v2";

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      headers: { Accept: "application/json" },
      signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") throw err;
    throw new MenuError(
      "Keine Verbindung zur Mensa. Bitte Internetverbindung prüfen.",
    );
  }

  if (!response.ok) {
    throw new MenuError(
      `OpenMensa antwortete mit Status ${response.status}.`,
      response.status,
    );
  }

  return (await response.json()) as T;
}

/**
 * List the serving days a canteen has data for (today and upcoming).
 * Returns an empty array if the canteen has no published days.
 */
export async function fetchDays(
  canteenId: number,
  signal?: AbortSignal,
): Promise<Day[]> {
  return getJson<Day[]>(`/canteens/${canteenId}/days`, signal);
}

/**
 * Fetch the meals served at a canteen on a given ISO date.
 *
 * OpenMensa replies 404 when a day has no menu (e.g. weekends or holidays);
 * we treat that as "no meals" rather than an error.
 */
export async function fetchMeals(
  canteenId: number,
  date: string,
  signal?: AbortSignal,
): Promise<Meal[]> {
  try {
    return await getJson<Meal[]>(
      `/canteens/${canteenId}/days/${date}/meals`,
      signal,
    );
  } catch (err) {
    if (err instanceof MenuError && err.status === 404) return [];
    throw err;
  }
}
