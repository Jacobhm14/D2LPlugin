import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { getPlanStatus } from "../lib/claude-code";
import { D2LClient, parseContentUrl, type Course } from "../lib/d2l";
import { DEFAULT_SETTINGS, loadSettings, saveSettings, type Settings } from "../lib/storage";
import { Ctx, errorMessage, type AppCtx, type SettingsPart, type TabId } from "./hooks";
import { PlannerTab } from "./PlannerTab";
import { SettingsTab } from "./SettingsTab";
import { StudyTab } from "./StudyTab";
import { TutorTab } from "./TutorTab";
import { followTheme } from "./theme";
import { useAutoSync } from "./useSync";

const TABS: { id: TabId; label: string }[] = [
  { id: "study", label: "Study" },
  { id: "tutor", label: "Tutor" },
  { id: "planner", label: "Planner" },
  { id: "settings", label: "Settings" },
];

export function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  // Settings save on every change, so the next one can come before the last has rendered.
  const latest = useRef<Settings | null>(null);
  latest.current = settings;
  const [tab, setTab] = useState<TabId>("study");
  const [settingsPart, setSettingsPart] = useState<SettingsPart>("general");
  const [courses, setCourses] = useState<Course[] | null>(null);
  const [coursesError, setCoursesError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [pageContext, setPageContext] = useState<AppCtx["pageContext"]>(null);
  const [openTab, setOpenTab] = useState<AppCtx["openTab"]>(null);
  useAutoSync();

  useEffect(() => {
    loadSettings().then((s) => {
      setSettings(s);
      if (s.connection === "apiKey") {
        if (!s.apiKey) setTab("settings");
      } else {
        getPlanStatus().then(
          (p) => !p.loggedIn && setTab("settings"),
          () => setTab("settings"),
        );
      }
    });
  }, []);

  const theme = settings?.theme;
  useEffect(() => (theme ? followTheme(theme) : undefined), [theme]);

  const origin = settings?.d2lOrigin ?? DEFAULT_SETTINGS.d2lOrigin;
  const d2l = useMemo(() => new D2LClient(origin), [origin]);

  useEffect(() => {
    if (!settings) return;
    setCourses(null);
    setCoursesError(null);
    d2l
      .getCourses()
      .then(setCourses)
      .catch((e) => setCoursesError(errorMessage(e)));
  }, [d2l, reloadKey, !!settings]);

  // Track which page is open so it can be preselected or added with one click.
  useEffect(() => {
    const check = async () => {
      const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
      setPageContext(t?.url?.startsWith(origin) ? parseContentUrl(t.url) : null);
      setOpenTab(t?.id !== undefined && t.url?.startsWith("https://") ? { id: t.id, url: t.url, title: t.title ?? "" } : null);
    };
    check();
    const onActivated = () => void check();
    const onUpdated = (_id: number, info: chrome.tabs.OnUpdatedInfo) => {
      if (info.url || info.title) void check();
    };
    chrome.tabs.onActivated.addListener(onActivated);
    chrome.tabs.onUpdated.addListener(onUpdated);
    return () => {
      chrome.tabs.onActivated.removeListener(onActivated);
      chrome.tabs.onUpdated.removeListener(onUpdated);
    };
  }, [origin]);

  if (!settings) return <div class="pad muted">Loading…</div>;

  const ctx: AppCtx = {
    settings,
    updateSettings: async (patch) => {
      const next = { ...latest.current!, ...patch };
      latest.current = next;
      setSettings(next);
      await saveSettings(next);
    },
    d2l,
    courses,
    coursesError,
    reloadCourses: () => setReloadKey((k) => k + 1),
    pageContext,
    openTab,
    goTo: (to, part = "general") => {
      setTab(to);
      if (to === "settings") setSettingsPart(part);
    },
  };

  return (
    <Ctx.Provider value={ctx}>
      <div class="app">
        <nav class="tabs" aria-label="Sections">
          {TABS.map((t) => (
            <button
              key={t.id}
              class="tab"
              aria-current={tab === t.id ? "page" : undefined}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </nav>
        <main class="content">
          {/* Keep tabs mounted so in-progress work survives switching. */}
          <div class="page" hidden={tab !== "study"}>
            <StudyTab />
          </div>
          <div class="page" hidden={tab !== "tutor"}>
            {/* Other tabs add missed questions, so it has to know when it's opened. */}
            <TutorTab visible={tab === "tutor"} />
          </div>
          <div class="page" hidden={tab !== "planner"}>
            <PlannerTab />
          </div>
          <div class="page" hidden={tab !== "settings"}>
            <SettingsTab visible={tab === "settings"} part={settingsPart} onPart={setSettingsPart} />
          </div>
        </main>
      </div>
    </Ctx.Provider>
  );
}
