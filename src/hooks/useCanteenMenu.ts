import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

import type { Canteen } from "@/constants/canteens";
import { fetchFiegeDays, fetchFiegeMeals } from "@/services/fiege";
import {
  readCachedDays,
  readCachedMeals,
  saveCachedDays,
  saveCachedMeals,
} from "@/services/menuCache";
import { fetchDays, fetchMeals } from "@/services/openmensa";
import { MenuError, type Day, type Meal } from "@/services/types";
import { todayISO } from "@/utils/format";

type Status = "loading" | "ready" | "error";

interface CanteenMenuState {
  status: Status;
  errorMessage: string | null;
  days: Day[];
  selectedDate: string | null;
  meals: Meal[];
  selectDate: (date: string) => void;
  reload: () => void;
}

/**
 * The selected date, tagged with the canteen it belongs to. On a canteen switch
 * both effects run in the same commit with the old selection still in state;
 * the tag lets the meals effect skip that stale date instead of fetching it for
 * the new canteen.
 */
type Selection = { canteenId: number; date: string } | null;

const GENERIC_ERROR = "Etwas ist schiefgelaufen. Bitte erneut versuchen.";

/** Pick today if the canteen serves today, otherwise the next open day. */
function pickDefaultDate(days: Day[]): string | null {
  const open = days.filter((d) => !d.closed);
  if (open.length === 0) return null;
  const today = todayISO();
  return open.find((d) => d.date >= today)?.date ?? open[0].date;
}

function loadDays(canteen: Canteen, signal: AbortSignal): Promise<Day[]> {
  return canteen.source === "fiege"
    ? fetchFiegeDays(signal)
    : fetchDays(canteen.id, signal);
}

function loadMeals(
  canteen: Canteen,
  date: string,
  signal: AbortSignal,
): Promise<Meal[]> {
  return canteen.source === "fiege"
    ? fetchFiegeMeals(date, signal)
    : fetchMeals(canteen.id, date, signal);
}

function errorText(err: unknown): string {
  return err instanceof MenuError ? err.message : GENERIC_ERROR;
}

/**
 * Loads the serving days for a canteen and the meals for the selected day.
 *
 * Cached data (see `@/services/menuCache`) is shown as soon as it is read and
 * replaced once the network answers; a failed request only surfaces as an error
 * when there is nothing cached to show. Reloads when the canteen changes, on
 * `reload` (the error state's retry button), and when the app returns to the
 * foreground on a later day than it last loaded.
 */
export function useCanteenMenu(canteen: Canteen): CanteenMenuState {
  const [status, setStatus] = useState<Status>("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [days, setDays] = useState<Day[]>([]);
  const [selection, setSelection] = useState<Selection>(null);
  const [meals, setMeals] = useState<Meal[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  /** The day the current days list was loaded on. */
  const loadedOn = useRef(todayISO());

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);
  const selectDate = useCallback(
    (date: string) => setSelection({ canteenId: canteen.id, date }),
    [canteen.id],
  );

  // A backgrounded app would otherwise keep showing yesterday as "Heute".
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active" && todayISO() !== loadedOn.current) reload();
    });
    return () => sub.remove();
  }, [reload]);

  // Load available days whenever the canteen (or reload key) changes.
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const today = todayISO();
    loadedOn.current = today;
    let fetched = false;

    setStatus("loading");
    setErrorMessage(null);
    setMeals([]);
    setDays([]);
    setSelection(null);

    const applyDays = (next: Day[]) => {
      setDays(next);
      const fallback = pickDefaultDate(next);
      // Keep the cached pick if the fresh list still has it, so the meals
      // effect doesn't refetch the same day.
      setSelection((prev) =>
        prev?.canteenId === canteen.id &&
        next.some((d) => d.date === prev.date && !d.closed)
          ? prev
          : fallback
            ? { canteenId: canteen.id, date: fallback }
            : null,
      );
      // `status` stays "loading" until meals for the chosen day arrive.
      if (fallback === null) {
        setMeals([]);
        setStatus("ready");
      }
    };

    const cached = readCachedDays(canteen.id, today);
    cached.then((cachedDays) => {
      if (!fetched && !signal.aborted && cachedDays.length > 0) {
        applyDays(cachedDays);
      }
    });

    loadDays(canteen, signal).then(
      (fetchedDays) => {
        if (signal.aborted) return;
        fetched = true;
        applyDays(fetchedDays);
        saveCachedDays(canteen.id, fetchedDays);
      },
      async (err) => {
        if (signal.aborted) return;
        // Offline with a cached copy: keep showing it.
        if ((await cached).length > 0 || signal.aborted) return;
        setStatus("error");
        setErrorMessage(errorText(err));
      },
    );

    return () => controller.abort();
  }, [canteen, reloadKey]);

  // Load meals whenever the selected date changes.
  useEffect(() => {
    if (!selection || selection.canteenId !== canteen.id) return;
    const { date } = selection;
    const controller = new AbortController();
    const { signal } = controller;
    let fetched = false;

    setStatus("loading");
    setErrorMessage(null);

    const cached = readCachedMeals(canteen.id, date);
    cached.then((cachedMeals) => {
      if (fetched || signal.aborted || !cachedMeals) return;
      setMeals(cachedMeals);
      setStatus("ready");
    });

    loadMeals(canteen, date, signal).then(
      (fetchedMeals) => {
        if (signal.aborted) return;
        fetched = true;
        setMeals(fetchedMeals);
        setStatus("ready");
        saveCachedMeals(canteen.id, date, fetchedMeals);
      },
      async (err) => {
        if (signal.aborted) return;
        if ((await cached) || signal.aborted) return;
        setStatus("error");
        setErrorMessage(errorText(err));
      },
    );

    return () => controller.abort();
  }, [canteen, selection]);

  return {
    status,
    errorMessage,
    days,
    selectedDate: selection?.canteenId === canteen.id ? selection.date : null,
    meals,
    selectDate,
    reload,
  };
}
