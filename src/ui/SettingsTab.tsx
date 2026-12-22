import { useEffect, useRef, useState } from "preact/hooks";
import { MODEL_LABELS, testApiKey } from "../lib/claude";
import {
  clearAllData,
  loadUsage,
  resetUsage,
  type ModelId,
  type Settings,
  type Theme,
  type Usage,
} from "../lib/storage";
import { errorMessage, useApp } from "./hooks";
import { PlanConnection } from "./PlanConnection";

export function SettingsTab() {
  const { settings, updateSettings, reloadCourses } = useApp();
  const [draft, setDraft] = useState<Settings>(settings);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [confirmWipe, setConfirmWipe] = useState(false);

  // The theme saves on its own, outside the draft. Save reads it from here because it can change
  // while Save waits on Chrome's permission prompt.
  const savedTheme = useRef(settings.theme);
  savedTheme.current = settings.theme;

  useEffect(() => void loadUsage().then(setUsage), [msg]);

  const p = draft.planner;
  const setP = (patch: Partial<Settings["planner"]>) => setDraft({ ...draft, planner: { ...p, ...patch } });

  async function save() {
    setMsg(null);
    let origin = draft.d2lOrigin.trim().replace(/\/+$/, "");
    try {
      origin = new URL(origin).origin;
    } catch {
      setMsg({ ok: false, text: "The D2L address should look like https://school.brightspace.com" });
      return;
    }
    if (origin !== settings.d2lOrigin) {
      const granted = await chrome.permissions.request({ origins: [origin + "/*"] });
      if (!granted) {
        setMsg({ ok: false, text: "Chrome needs permission to read that D2L site." });
        return;
      }
    }
    const next = { ...draft, apiKey: draft.apiKey.trim(), d2lOrigin: origin, theme: savedTheme.current };
    await updateSettings(next);
    setDraft(next);
    if (origin !== settings.d2lOrigin) reloadCourses();
    setMsg({ ok: true, text: "Saved." });
  }

  async function test() {
    setMsg(null);
    try {
      await testApiKey({ ...draft, apiKey: draft.apiKey.trim() });
      setMsg({ ok: true, text: "Your key works." });
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    }
  }

  return (
    <div class="stack">
      <section class="card">
        <h2>Claude</h2>
        <label class="field">
          <span>Use Claude with</span>
          <select
            value={draft.connection}
            onChange={(e) => setDraft({ ...draft, connection: e.currentTarget.value as Settings["connection"] })}
          >
            <option value="plan">Your Claude plan (Pro or Max)</option>
            <option value="apiKey">An Anthropic API key</option>
          </select>
        </label>
        {draft.connection === "plan" ? (
          <PlanConnection />
        ) : (
          <>
            <label class="field">
              <span>Anthropic API key</span>
              <div class="row">
                <input
                  class="grow"
                  type={(showKey ? "text" : "password") as "text"}
                  autocomplete="off"
                  spellcheck={false}
                  value={draft.apiKey}
                  placeholder="sk-ant-…"
                  onInput={(e) => setDraft({ ...draft, apiKey: e.currentTarget.value })}
                />
                <button class="secondary" onClick={() => setShowKey(!showKey)}>
                  {showKey ? "Hide" : "Show"}
                </button>
              </div>
            </label>
            <p class="small muted">
              Create a key at{" "}
              <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noreferrer">
                console.anthropic.com
              </a>
              . It's stored only in this browser and sent only to Anthropic.
            </p>
          </>
        )}
        <label class="field">
          <span>Model</span>
          <select value={draft.model} onChange={(e) => setDraft({ ...draft, model: e.currentTarget.value as ModelId })}>
            {(Object.keys(MODEL_LABELS) as ModelId[]).map((m) => (
              <option key={m} value={m}>
                {MODEL_LABELS[m]}
              </option>
            ))}
          </select>
        </label>
        {draft.connection === "apiKey" && (
          <button class="secondary" disabled={!draft.apiKey.trim()} onClick={test}>
            Test key
          </button>
        )}
      </section>

      <section class="card">
        <h2>Planner preferences</h2>
        <div class="grid2">
          <label class="field">
            <span>Earliest start</span>
            <input type="time" value={p.dayStart} onInput={(e) => setP({ dayStart: e.currentTarget.value })} />
          </label>
          <label class="field">
            <span>Latest end</span>
            <input type="time" value={p.dayEnd} onInput={(e) => setP({ dayEnd: e.currentTarget.value })} />
          </label>
          <label class="field">
            <span>Hours per weekday</span>
            <input
              type="number"
              min={0}
              max={14}
              step={0.5}
              value={p.weekdayHours}
              onInput={(e) => setP({ weekdayHours: Number(e.currentTarget.value) || 0 })}
            />
          </label>
          <label class="field">
            <span>Hours per weekend day</span>
            <input
              type="number"
              min={0}
              max={14}
              step={0.5}
              value={p.weekendHours}
              onInput={(e) => setP({ weekendHours: Number(e.currentTarget.value) || 0 })}
            />
          </label>
          <label class="field">
            <span>Block length (min)</span>
            <input
              type="number"
              min={15}
              max={180}
              step={5}
              value={p.blockMinutes}
              onInput={(e) => setP({ blockMinutes: Number(e.currentTarget.value) || 50 })}
            />
          </label>
        </div>
        <label class="field">
          <span>Regular commitments</span>
          <textarea
            rows={3}
            value={p.notes}
            placeholder="e.g. Work Tue/Thu 5–9pm. Gym Mon/Wed/Fri 7–8am. No studying Sunday morning."
            onInput={(e) => setP({ notes: e.currentTarget.value })}
          />
        </label>
      </section>

      <section class="card">
        <h2>D2L</h2>
        <label class="field">
          <span>Brightspace address</span>
          <input type="url" value={draft.d2lOrigin} onInput={(e) => setDraft({ ...draft, d2lOrigin: e.currentTarget.value })} />
        </label>
      </section>

      <div class="row sticky-save">
        <button class="primary grow" onClick={save}>
          Save settings
        </button>
      </div>
      {msg && <p class={msg.ok ? "ok-text" : "error"}>{msg.text}</p>}

      <section class="card">
        <h2>Appearance</h2>
        <label class="field">
          <span>Theme</span>
          <select
            value={settings.theme}
            onChange={(e) => updateSettings({ ...settings, theme: e.currentTarget.value as Theme })}
          >
            <option value="system">Match my device</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
      </section>

      <section class="card">
        <h2>Usage</h2>
        {usage && (
          <p>
            {usage.requests} requests · {(usage.inputTokens / 1000).toFixed(0)}K in /{" "}
            {(usage.outputTokens / 1000).toFixed(0)}K out · about <strong>${usage.costUsd.toFixed(2)}</strong>
          </p>
        )}
        <p class="small muted">
          API key costs are estimated from list prices; your Anthropic console shows the exact bill. Requests on your
          Claude plan count toward its usage limits and add $0 here.
        </p>
        <div class="row">
          <button
            class="secondary"
            onClick={async () => {
              await resetUsage();
              setUsage(await loadUsage());
            }}
          >
            Reset counter
          </button>
          {confirmWipe ? (
            <>
              <button
                class="danger"
                onClick={async () => {
                  await clearAllData();
                  setConfirmWipe(false);
                  setMsg({ ok: true, text: "Deleted study sets, tutoring sessions, plans, syllabus notes and review history. Textbooks were kept; delete those in the Study tab." });
                }}
              >
                Delete study sets, tutoring and plans
              </button>
              <button class="link" onClick={() => setConfirmWipe(false)}>
                Keep them
              </button>
            </>
          ) : (
            <button class="secondary" onClick={() => setConfirmWipe(true)}>
              Delete saved study data…
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
