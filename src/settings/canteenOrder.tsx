import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { MUENSTER_CANTEENS, type Canteen } from "@/constants/canteens";

/**
 * User-defined order of the canteen chips. Stored as a list of canteen IDs;
 * the canteen data itself stays in `@/constants/canteens`, so a stored order
 * survives edits to names, addresses or serving times.
 */

const STORAGE_KEY = "@mensa/canteen-order";

/** IDs in the order shipped with the app. */
const DEFAULT_ORDER = MUENSTER_CANTEENS.map((c) => c.id);

/**
 * Turn a stored ID list into a full, valid order: drop IDs we no longer know
 * and append canteens the stored order never saw (e.g. one added in a later
 * app version) in their default position at the end.
 */
function normalizeOrder(ids: unknown): number[] {
  if (!Array.isArray(ids)) return DEFAULT_ORDER;
  const known = ids.filter(
    (id): id is number =>
      typeof id === "number" && DEFAULT_ORDER.includes(id),
  );
  const unique = [...new Set(known)];
  return [...unique, ...DEFAULT_ORDER.filter((id) => !unique.includes(id))];
}

interface CanteenOrderContextValue {
  /** Canteens in the user's order — the single source of truth for the UI. */
  canteens: Canteen[];
  /** Move the canteen at `index` one position towards the front. */
  moveUp: (index: number) => void;
  /** Move the canteen at `index` one position towards the back. */
  moveDown: (index: number) => void;
  /** Restore the order the app ships with. */
  reset: () => void;
  /** Whether the current order differs from the default one. */
  isCustom: boolean;
}

const CanteenOrderContext = createContext<CanteenOrderContextValue | null>(null);

export function CanteenOrderProvider({ children }: { children: ReactNode }) {
  const [order, setOrder] = useState<number[]>(DEFAULT_ORDER);

  // Restore the saved order on first mount.
  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY).then((value) => {
      if (!value) return;
      try {
        setOrder(normalizeOrder(JSON.parse(value)));
      } catch {
        // Corrupt entry — keep the default order.
      }
    });
  }, []);

  const persist = (next: number[]) => {
    setOrder(next);
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next)).catch(() => {
      // Persisting the order is best-effort; ignore storage failures.
    });
  };

  const swap = (from: number, to: number) => {
    if (to < 0 || to >= order.length) return;
    const next = [...order];
    [next[from], next[to]] = [next[to], next[from]];
    persist(next);
  };

  const value = useMemo<CanteenOrderContextValue>(() => {
    const canteens = order.map(
      (id) => MUENSTER_CANTEENS.find((c) => c.id === id)!,
    );
    return {
      canteens,
      moveUp: (index) => swap(index, index - 1),
      moveDown: (index) => swap(index, index + 1),
      reset: () => persist(DEFAULT_ORDER),
      isCustom: order.some((id, index) => id !== DEFAULT_ORDER[index]),
    };
  }, [order]);

  return (
    <CanteenOrderContext.Provider value={value}>
      {children}
    </CanteenOrderContext.Provider>
  );
}

export function useCanteenOrder(): CanteenOrderContextValue {
  const ctx = useContext(CanteenOrderContext);
  if (!ctx)
    throw new Error("useCanteenOrder must be used within a CanteenOrderProvider");
  return ctx;
}
