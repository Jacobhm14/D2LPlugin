import type { Topic } from "../lib/d2l";
import { detectKind } from "../lib/extract";
import { cleanTitle, isPlayerUrl } from "../lib/open-page";
import { useApp } from "./hooks";
import { Icon } from "./parts";

export type PageKind = "video" | "slides" | "page";

/** What kind of file a D2L topic is, from its address. */
export function topicFileKind(t: Topic): string {
  return detectKind("", null, t.url?.replace(/[?#].*$/, "") ?? null);
}

/** Offers the page open in the browser, so it can be picked without finding it in the content list. */
export function OpenPageCard(props: {
  /** The open D2L topic, once the course content has loaded. */
  topic: Topic | null;
  added: boolean;
  reading: boolean;
  disabled: boolean;
  problem: string | null;
  onUse: () => void;
}) {
  const { settings, pageContext, openTab } = useApp();
  const { topic, added, reading, disabled, problem, onUse } = props;
  // In D2L only content topics are offered, so quizzes and assignments never are.
  if (!openTab || (openTab.url.startsWith(settings.d2lOrigin) && !pageContext?.topicId)) return null;

  const file = topic && topicFileKind(topic);
  const kind: PageKind = file === "video" || isPlayerUrl(openTab.url) || isPlayerUrl(topic?.url ?? "") ? "video" : file === "pptx" ? "slides" : "page";
  const label = { video: "Use this video", slides: "Use these slides", page: "Use this page" }[kind];
  return (
    <section class="open-page" aria-label="Open in your browser">
      <div class="row">
        <div class="grow">
          <span class="muted small block">Open in your browser</span>
          <strong class="open-page-title">{topic?.title ?? cleanTitle(openTab.title)}</strong>
        </div>
        {added ? (
          <span class="confirmed" role="status">
            <Icon name="check" />
            Selected
          </span>
        ) : (
          <button class="primary" disabled={disabled || reading} onClick={onUse}>
            {reading ? "Reading…" : label}
          </button>
        )}
      </div>
      {problem && (
        <p class="error small" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}
