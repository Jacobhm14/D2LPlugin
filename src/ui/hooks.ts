import { createContext } from "preact";
import { useContext, useEffect, useReducer, useRef } from "preact/hooks";
import type { Course, D2LClient } from "../lib/d2l";
import type { OpenTab } from "../lib/open-page";
import { watchArrivals, type Settings, type SyncedName } from "../lib/storage";

export interface AppCtx {
  settings: Settings;
  /** Saves the given settings and keeps the rest. */
  updateSettings: (patch: Partial<Settings>) => Promise<void>;
  d2l: D2LClient;
  courses: Course[] | null;
  coursesError: string | null;
  reloadCourses: () => void;
  /** Course/topic of the D2L page open in the active tab, if any. */
  pageContext: { courseId: number; topicId: number | null } | null;
  /** The web page in the active tab, in or outside D2L. */
  openTab: OpenTab | null;
  /** Opens a tab. Settings opens on its general part unless another is asked for. */
  goTo: (tab: TabId, settingsPart?: SettingsPart) => void;
}

export type TabId = "study" | "planner" | "tutor" | "settings";
export type SettingsPart = "general" | "memory";

export const Ctx = createContext<AppCtx | null>(null);

export function useApp(): AppCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("App context missing");
  return c;
}

/** Calls back with the ids of items of one kind that were changed or deleted on another device. */
export function useArrivals(name: SyncedName, onArrive: (ids: string[]) => void): void {
  const latest = useRef(onArrive);
  latest.current = onArrive;
  useEffect(
    () =>
      watchArrivals((arrived) => {
        if (arrived.name === name) latest.current(arrived.ids);
      }),
    [name],
  );
}

/** Counts how often a set's progress came from another device. In a key, it makes the set's questions load it. */
export function useProgressArrivals(setId: string | undefined): number {
  const [count, add] = useReducer((n: number) => n + 1, 0);
  useArrivals("studyProgress", (ids) => {
    if (setId !== undefined && ids.includes(setId)) add(0);
  });
  return count;
}

/** Courses in the current term: recently started and not long finished. */
export function currentCourses(courses: Course[], now = new Date()): Course[] {
  const soon = now.getTime() + 30 * 864e5;
  const recent = now.getTime() - 21 * 864e5;
  return courses
    .filter((c) => c.isActive)
    .filter((c) => !c.startDate || new Date(c.startDate).getTime() <= soon)
    .filter((c) => !c.endDate || new Date(c.endDate).getTime() >= recent)
    .sort((a, b) => (b.lastAccessed ?? "").localeCompare(a.lastAccessed ?? ""));
}

export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}
