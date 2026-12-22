// The pieces every tab is built from, so the same thing always looks and works the same way.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";

const ICONS = {
  back: "M10 3 5 8l5 5",
  chevron: "m6 3 5 5-5 5",
  check: "m3 8.5 3.5 3.5L13 4.5",
  close: "m4 4 8 8m0-8-8 8",
  plus: "M8 3v10M3 8h10",
  trash: "M2.5 4.5h11M6 4.5v-2h4v2M4 4.5l.6 9h6.8l.6-9M6.7 7v4M9.3 7v4",
};

export function Icon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg class={`glyph glyph-${name}`} viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

/** Goes up one level. The label names the place it leads to. */
export function BackButton({ onClick, children }: { onClick: () => void; children: ComponentChildren }) {
  return (
    <button class="quiet back" onClick={onClick}>
      <Icon name="back" />
      {children}
    </button>
  );
}

/** Switches between the views of one screen. */
export function Segmented<T extends string>(props: {
  label: string;
  value: T;
  options: { id: T; label: string; count?: number }[];
  onChange: (id: T) => void;
}) {
  return (
    <div class="segmented" role="group" aria-label={props.label}>
      {props.options.map((o) => (
        <button key={o.id} aria-pressed={props.value === o.id} onClick={() => props.onChange(o.id)}>
          {o.label}
          {!!o.count && <span class="count"> {o.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Optional settings, folded away. The summary says what they're set to, so it rarely has to be opened. */
export function Disclosure({ title, summary, children }: { title: string; summary?: string; children: ComponentChildren }) {
  return (
    <details class="disclosure">
      <summary>
        <Icon name="chevron" />
        <span class="disclosure-title">{title}</span>
        {summary && <span class="disclosure-summary">{summary}</span>}
      </summary>
      <div class="disclosure-body">{children}</div>
    </details>
  );
}

/** What Claude is doing now, and a way to stop it. */
export function Working({ status, onCancel }: { status: string; onCancel?: () => void }) {
  return (
    <div class="row working">
      <span class="spinner" aria-hidden="true" />
      <span class="grow" role="status">
        {status}
      </span>
      {onCancel && (
        <button type="button" class="secondary" onClick={onCancel}>
          Cancel
        </button>
      )}
    </div>
  );
}

/** Stays at the bottom of the panel, so a screen's main button is always in view. */
export function ActionBar(props: {
  /** Set while a request is running. */
  status: string | null;
  onCancel: () => void;
  error: string | null;
  /** What's chosen so far, or what's still missing. */
  hint: string;
  children: ComponentChildren;
}) {
  return (
    <div class="action-bar">
      {props.error && !props.status && (
        <p class="error" role="alert">
          {props.error}
        </p>
      )}
      {props.status ? (
        <Working status={props.status} onCancel={props.onCancel} />
      ) : (
        <div class="row">
          <span class="grow small muted">{props.hint}</span>
          {props.children}
        </div>
      )}
    </div>
  );
}

export function ConfirmDelete(props: { question: string; disabled?: boolean; onDelete: () => void; onKeep: () => void }) {
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => keep.current?.focus(), []);
  return (
    <div
      class="row grow"
      role="group"
      aria-label={props.question}
      onKeyDown={(e) => {
        if (e.key === "Escape") props.onKeep();
      }}
    >
      <span class="grow wrap-anywhere">{props.question}</span>
      <button ref={keep} class="secondary" onClick={props.onKeep}>
        Keep
      </button>
      <button class="danger" disabled={props.disabled} onClick={props.onDelete}>
        Delete
      </button>
    </div>
  );
}

/** A saved study set, session or plan: open it, or delete it after confirming. */
export function SavedRow(props: { title: string; detail: string; side?: string; question: string; onOpen: () => void; onDelete: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const refocus = useRef(false);
  if (confirming) {
    return (
      <li class="row">
        <ConfirmDelete
          question={props.question}
          onDelete={props.onDelete}
          onKeep={() => {
            refocus.current = true;
            setConfirming(false);
          }}
        />
      </li>
    );
  }
  return (
    <li class="saved-row">
      <button class="saved-open" onClick={props.onOpen}>
        <strong>{props.title}</strong>
        <span class="saved-detail">
          <span>{props.detail}</span>
          {props.side && <span class="saved-side">{props.side}</span>}
        </span>
      </button>
      <button
        class="icon"
        title="Delete"
        aria-label={`Delete ${props.title}`}
        ref={(el) => {
          if (!el || !refocus.current) return;
          refocus.current = false;
          el.focus();
        }}
        onClick={() => setConfirming(true)}
      >
        <Icon name="trash" />
      </button>
    </li>
  );
}

/** A real file input covers the button, invisibly, so clicks, keyboard and drag-and-drop all work. */
export function FileButton(props: {
  label: string;
  accept: string;
  disabled?: boolean;
  inputRef?: { current: HTMLInputElement | null };
  onFiles: (files: File[]) => void;
}) {
  return (
    <label class={props.disabled ? "secondary file-button disabled" : "secondary file-button"}>
      <input
        ref={props.inputRef}
        type="file"
        accept={props.accept}
        multiple
        disabled={props.disabled}
        onChange={(e) => {
          const files = [...(e.currentTarget.files ?? [])];
          e.currentTarget.value = ""; // Lets the same file be picked again after a problem.
          if (files.length) props.onFiles(files);
        }}
      />
      <Icon name="plus" />
      {props.label}
    </label>
  );
}

export function StepBar({ label, value, max }: { label: string; value: number; max: number }) {
  return (
    <div class="step-bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}>
      <div style={{ width: `${max ? (100 * value) / max : 0}%` }} />
    </div>
  );
}

/** What a set or session is, at the top of its screen. */
export function MadeFrom({ title, courseName, sources }: { title: string; courseName: string; sources: string[] }) {
  const from = `From ${sources.join(", ")}`;
  return (
    <header class="made-from">
      <h2>{title}</h2>
      <p class="muted small">{courseName}</p>
      <p class="muted small sources" title={from}>
        {from}
      </p>
    </header>
  );
}
