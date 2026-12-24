import { describe, expect, it, vi } from "vitest";
import { clearAllData, loadSettings, saveSettings } from "../src/lib/storage";
import { resolveTheme } from "../src/ui/theme";

describe("theme", () => {
  it("follows the device only when asked to", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });

  it("defaults for older settings and survives deleting study data", async () => {
    const data: Record<string, unknown> = { settings: { apiKey: "k" }, studySets: { a: 1 } };
    const local = {
      get: async (key: string) => ({ [key]: data[key] }),
      set: async (items: object) => void Object.assign(data, items),
      getKeys: async () => Object.keys(data),
      remove: async (keys: string[]) => keys.forEach((k) => delete data[k]),
    };
    vi.stubGlobal("chrome", { storage: { local } });

    const settings = await loadSettings();
    expect(settings.theme).toBe("system");
    await saveSettings({ ...settings, theme: "light" });
    await clearAllData();
    // What was deleted is noted, so synced devices delete it too.
    expect(data).toEqual({ settings: { ...settings, theme: "light" }, "changed:studySets": { a: expect.any(Number) } });
    vi.unstubAllGlobals();
  });
});
