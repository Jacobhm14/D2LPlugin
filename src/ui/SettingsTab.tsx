import { useEffect, useState } from "preact/hooks";
import { MODEL_LABELS, testApiKey } from "../lib/claude";
import { clearAllData, loadUsage, resetUsage, type ModelId, type Settings, type Theme, type Usage } from "../lib/storage";
import { syncNow } from "../lib/sync";
import { errorMessage, useApp, type SettingsPart } from "./hooks";
import { NumField } from "./NumField";
import { Segmented } from "./parts";
import { PlanConnection } from "./PlanConnection";
import { SyncSection } from "./SyncSection";
import { MemorySettings } from "./Textbooks";
import { useSyncState } from "./useSync";

interface Message {
  ok: boolean;
  text: string;
}

function Result({ message }: { message: Message | null }) {
  return (
    <div role="status" hidden={!message}>
      {message && <p class={message.ok ? "ok-text" : "error"}>{message.text}</p>}
    </div>
  );
}

/** Everything saves as it's changed. Only the D2L address has a button, because Chrome may have to ask first. */
export function SettingsTab(props: { visible: boolean; part: SettingsPart; onPart: (part: SettingsPart) => void }) {
  const { settings, updateSettings } = useApp();
  const { visible, part, onPart } = props;
  return (
    <div class="page gap">
      <Segmented
        label="Settings"
        value={part}
        onChange={onPart}
        options={[
          { id: "general", label: "General" },
          { id: "memory", label: "Memory" },
        ]}
      />
      {/* Both stay mounted, so nothing half-typed is lost when switching. */}
      <div class="stack" hidden={part !== "memory"}>
        <MemorySettings />
        <SyncSection />
      </div>
      <div class="stack" hidden={part !== "general"}>
        <p class="muted">Changes save as you make them.</p>
        <ClaudeSection />
        <PlannerSection />
        <section class="section">
          <h3>Appearance</h3>
          <Segmented<Theme>
            label="Theme"
            value={settings.theme}
            onChange={(theme) => void updateSettings({ theme })}
            options={[
              { id: "system", label: "Match device" },
              { id: "light", label: "Light" },
              { id: "dark", label: "Dark" },
            ]}
          />
        </section>
        <AddressSection />
        <DataSection visible={visible} />
      </div>
    </div>
  );
}

function ClaudeSection() {
  const { settings, updateSettings } = useApp();
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<Message | null>(null);

  async function test() {
    setTesting(true);
    setResult(null);
    try {
      await testApiKey(settings);
      setResult({ ok: true, text: "Your key works." });
    } catch (e) {
      setResult({ ok: false, text: errorMessage(e) });
    } finally {
      setTesting(false);
    }
  }

  return (
    <section class="section">
      <h3>Claude</h3>
      <label class="field">
        <span>Use Claude with</span>
        <select
          value={settings.connection}
          onChange={(e) => void updateSettings({ connection: e.currentTarget.value as Settings["connection"] })}
        >
          <option value="plan">Your Claude plan (Pro or Max)</option>
          <option value="apiKey">An Anthropic API key</option>
        </select>
      </label>
      {settings.connection === "plan" ? (
        <PlanConnection />
      ) : (
        <>
          <label class="field">
            <span>Anthropic API key</span>
            <input
              type={(showKey ? "text" : "password") as "text"}
              autocomplete="off"
              spellcheck={false}
              value={settings.apiKey}
              placeholder="sk-ant-…"
              onInput={(e) => {
                setResult(null);
                void updateSettings({ apiKey: e.currentTarget.value.trim() });
              }}
            />
          </label>
          <div class="row">
            <button class="secondary" disabled={!settings.apiKey || testing} onClick={test}>
              {testing ? "Testing…" : "Test key"}
            </button>
            <button class="quiet" aria-pressed={showKey} onClick={() => setShowKey(!showKey)}>
              {showKey ? "Hide key" : "Show key"}
            </button>
          </div>
          <Result message={result} />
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
        <select value={settings.model} onChange={(e) => void updateSettings({ model: e.currentTarget.value as ModelId })}>
          {(Object.keys(MODEL_LABELS) as ModelId[]).map((m) => (
            <option key={m} value={m}>
              {MODEL_LABELS[m]}
            </option>
          ))}
        </select>
      </label>
    </section>
  );
}

function PlannerSection() {
  const { settings, updateSettings } = useApp();
  const p = settings.planner;
  const set = (patch: Partial<Settings["planner"]>) => void updateSettings({ planner: { ...p, ...patch } });
  const time = (label: string, key: "dayStart" | "dayEnd") => (
    <label class="field">
      <span>{label}</span>
      <input
        type="time"
        value={p[key]}
        onInput={(e) => {
          if (e.currentTarget.value) set({ [key]: e.currentTarget.value });
        }}
        onBlur={(e) => (e.currentTarget.value = p[key])} // A half-cleared time isn't saved, so don't leave it showing.
      />
    </label>
  );
  return (
    <section class="section">
      <h3>Study hours</h3>
      <p class="muted small">The Planner fits your week around these.</p>
      <div class="grid2">
        {time("Earliest start", "dayStart")}
        {time("Latest end", "dayEnd")}
        <NumField label="Hours per weekday" max={14} step={0.5} value={p.weekdayHours} onInput={(weekdayHours) => set({ weekdayHours })} />
        <NumField label="Hours per weekend day" max={14} step={0.5} value={p.weekendHours} onInput={(weekendHours) => set({ weekendHours })} />
        <NumField label="Minutes per block" min={15} max={180} step={5} value={p.blockMinutes} onInput={(blockMinutes) => set({ blockMinutes })} />
      </div>
      <label class="field">
        <span>Regular commitments</span>
        <textarea
          rows={3}
          value={p.notes}
          placeholder="e.g. Work Tue/Thu 5–9pm. Gym Mon/Wed/Fri 7–8am. No studying Sunday morning."
          onInput={(e) => set({ notes: e.currentTarget.value })}
        />
      </label>
    </section>
  );
}

function AddressSection() {
  const { settings, updateSettings } = useApp();
  const [address, setAddress] = useState(settings.d2lOrigin);
  const [result, setResult] = useState<Message | null>(null);
  const changed = address.trim().replace(/\/+$/, "") !== settings.d2lOrigin;

  async function save() {
    let origin: string;
    try {
      origin = new URL(address.trim()).origin;
      if (!origin.startsWith("https://")) throw new Error();
    } catch {
      setResult({ ok: false, text: "Enter the full address, like https://school.brightspace.com" });
      return;
    }
    if (origin !== settings.d2lOrigin && !(await chrome.permissions.request({ origins: [origin + "/*"] }))) {
      setResult({ ok: false, text: "Chrome needs your permission to read that site. Save the address again to allow it." });
      return;
    }
    await updateSettings({ d2lOrigin: origin });
    setAddress(origin);
    setResult({ ok: true, text: "Address saved." });
  }

  return (
    <section class="section">
      <h3>D2L</h3>
      <form
        class="stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label class="field">
          <span>Your school's Brightspace address</span>
          <input
            type="url"
            value={address}
            onInput={(e) => {
              setAddress(e.currentTarget.value);
              setResult(null);
            }}
          />
        </label>
        {changed && (
          <button type="submit" class="primary start">
            Save address
          </button>
        )}
        <Result message={result} />
      </form>
    </section>
  );
}

function DataSection({ visible }: { visible: boolean }) {
  const { settings } = useApp();
  const synced = useSyncState()?.on;
  const [usage, setUsage] = useState<Usage | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [result, setResult] = useState<Message | null>(null);

  // The tab stays mounted, and requests are made elsewhere, so count again whenever it's shown.
  useEffect(() => {
    if (visible) void loadUsage().then(setUsage);
  }, [visible]);

  async function deleteAll() {
    setDeleting(true);
    try {
      // What's only on another device so far has to be here to be deleted too. Otherwise it would arrive later.
      if (synced) await syncNow();
      await clearAllData();
      setUsage(await loadUsage());
      setConfirming(false);
      setResult({ ok: true, text: "Study data deleted. To remove textbooks too, delete them under Memory." });
    } finally {
      setDeleting(false);
    }
  }

  const thousands = (n: number) => `${Math.round(n / 1000).toLocaleString()}K`;
  return (
    <section class="section">
      <h3>Usage and saved data</h3>
      {usage && (
        <div class="row">
          <p class="grow">
            {usage.requests.toLocaleString()} request{usage.requests === 1 ? "" : "s"} to Claude
            {(settings.connection === "apiKey" || usage.costUsd > 0) && (
              <>
                , about <strong>${usage.costUsd.toFixed(2)}</strong>
              </>
            )}
            <span class="block small muted">
              {thousands(usage.inputTokens)} tokens sent, {thousands(usage.outputTokens)} received
            </span>
          </p>
          <button
            class="quiet"
            onClick={async () => {
              await resetUsage();
              setUsage(await loadUsage());
            }}
          >
            Reset
          </button>
        </div>
      )}
      <p class="small muted">
        {settings.connection === "apiKey"
          ? "Costs are estimated from list prices. Your Anthropic console shows the exact bill."
          : "Requests count toward your Claude plan's usage limits."}
      </p>
      {confirming ? (
        <div class="card" role="group" aria-label="Delete saved study data?">
          <p>
            <strong>Delete all saved study data?</strong> This removes study sets, tutoring sessions, plans, syllabus notes and
            missed questions{synced && ", here and on your other synced devices"}. Settings and textbooks stay.
          </p>
          <div class="row">
            <button class="danger" disabled={deleting} onClick={deleteAll}>
              {deleting ? "Deleting…" : "Delete study data"}
            </button>
            <button class="secondary" disabled={deleting} onClick={() => setConfirming(false)}>
              Keep it
            </button>
          </div>
        </div>
      ) : (
        <button
          class="secondary start"
          onClick={() => {
            setResult(null);
            setConfirming(true);
          }}
        >
          Delete study data…
        </button>
      )}
      <Result message={result} />
    </section>
  );
}
