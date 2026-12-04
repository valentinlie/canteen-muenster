import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, renderHook, waitFor } from "@testing-library/react-native";
import { AppState } from "react-native";

import { MUENSTER_CANTEENS, type Canteen } from "@/constants/canteens";
import { resetMenuCacheMemory } from "@/services/menuCache";
import { fetchDays, fetchMeals } from "@/services/openmensa";
import { MenuError, type Meal } from "@/services/types";
import { todayISO } from "@/utils/format";
import { useCanteenMenu } from "./useCanteenMenu";

jest.mock("@/services/openmensa");
jest.mock("@/utils/format", () => ({
  ...jest.requireActual("@/utils/format"),
  todayISO: jest.fn(),
}));

const mockFetchDays = jest.mocked(fetchDays);
const mockFetchMeals = jest.mocked(fetchMeals);
const mockToday = jest.mocked(todayISO);

const [A, B] = MUENSTER_CANTEENS;
const meal = (name: string): Meal => ({
  id: name.length,
  name,
  category: "Hauptgericht",
  prices: { students: 3, employees: 5, pupils: null, others: null },
  notes: [],
});
const offline = () =>
  Promise.reject(new MenuError("Keine Verbindung zur Mensa."));

let appStateSpy: jest.SpiedFunction<typeof AppState.addEventListener> | undefined;
afterEach(() => appStateSpy?.mockRestore());

beforeEach(async () => {
  // Not resetAllMocks: that would also wipe the AsyncStorage mock.
  mockFetchDays.mockReset();
  mockFetchMeals.mockReset();
  await AsyncStorage.clear();
  resetMenuCacheMemory();
  mockToday.mockReturnValue("2026-12-04");
  mockFetchDays.mockImplementation(async (id) => [
    { date: id === A.id ? "2026-12-04" : "2026-12-07", closed: false },
  ]);
  mockFetchMeals.mockImplementation(async (id, date) => [
    meal(`${id} ${date}`),
  ]);
});

it("loads today's meals", async () => {
  const { result } = await renderHook(() => useCanteenMenu(A));
  await waitFor(() => expect(result.current.status).toBe("ready"));
  expect(result.current.selectedDate).toBe("2026-12-04");
  expect(result.current.meals).toEqual([meal(`${A.id} 2026-12-04`)]);
});

it("never fetches the previous canteen's date for a new canteen", async () => {
  const { result, rerender } = await renderHook(
    ({ canteen }: { canteen: Canteen }) => useCanteenMenu(canteen),
    { initialProps: { canteen: A } },
  );
  await waitFor(() => expect(result.current.status).toBe("ready"));

  await rerender({ canteen: B });
  await waitFor(() => expect(result.current.selectedDate).toBe("2026-12-07"));
  await waitFor(() => expect(result.current.status).toBe("ready"));

  expect(mockFetchMeals).not.toHaveBeenCalledWith(
    B.id,
    "2026-12-04",
    expect.anything(),
  );
});

it("shows the cached menu when offline", async () => {
  const first = await renderHook(() => useCanteenMenu(A));
  await waitFor(() => expect(first.result.current.status).toBe("ready"));
  await first.unmount();

  mockFetchDays.mockImplementation(offline);
  mockFetchMeals.mockImplementation(offline);
  resetMenuCacheMemory(); // read back from storage, as after a restart

  const { result } = await renderHook(() => useCanteenMenu(A));
  await waitFor(() => expect(result.current.status).toBe("ready"));
  expect(result.current.meals).toEqual([meal(`${A.id} 2026-12-04`)]);
  expect(result.current.errorMessage).toBeNull();
});

it("shows an error when offline with nothing cached", async () => {
  mockFetchDays.mockImplementation(offline);
  const { result } = await renderHook(() => useCanteenMenu(A));
  await waitFor(() => expect(result.current.status).toBe("error"));
  expect(result.current.errorMessage).toBe("Keine Verbindung zur Mensa.");
});

it("reloads when the app returns to the foreground on a new day", async () => {
  const listeners: ((state: string) => void)[] = [];
  appStateSpy = jest
    .spyOn(AppState, "addEventListener")
    .mockImplementation((_type, listener) => {
      listeners.push(listener as (state: string) => void);
      return { remove: () => {} } as ReturnType<typeof AppState.addEventListener>;
    });

  const { result } = await renderHook(() => useCanteenMenu(A));
  await waitFor(() => expect(result.current.status).toBe("ready"));

  // Same day: nothing happens.
  await act(async () => listeners.forEach((l) => l("active")));
  expect(mockFetchDays).toHaveBeenCalledTimes(1);

  mockToday.mockReturnValue("2026-12-05");
  mockFetchDays.mockResolvedValue([{ date: "2026-12-07", closed: false }]);
  await act(async () => listeners.forEach((l) => l("active")));

  await waitFor(() => expect(result.current.selectedDate).toBe("2026-12-07"));
  expect(mockFetchDays).toHaveBeenCalledTimes(2);
});
