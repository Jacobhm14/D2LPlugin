// Tiny Markdown renderer (headings, nested lists, bold, italic, inline code, paragraphs).
// Builds elements directly; never uses innerHTML, so model output can't inject markup.
import type { ComponentChildren } from "preact";

function inline(text: string): ComponentChildren[] {
  const out: ComponentChildren[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*|_[^_]+_)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    if (t.startsWith("**")) out.push(<strong key={k++}>{t.slice(2, -2)}</strong>);
    else if (t.startsWith("`")) out.push(<code key={k++}>{t.slice(1, -1)}</code>);
    else out.push(<em key={k++}>{t.slice(1, -1)}</em>);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export interface List {
  ordered: boolean;
  /** The number of the first item, so steps keep counting when something comes between them. */
  start: number;
  indent: number;
  /** What each item holds, in order: its text, then any lists and paragraphs indented under it. */
  items: (string | List)[][];
}
export type Block = { level: number; text: string } | List; // Level 0 is a paragraph.

export function parseMarkdown(text: string): Block[] {
  const blocks: Block[] = [];
  let open: List[] = []; // The list being read, outermost first.
  let para: string[] = [];
  let afterBlank = false;

  const flushPara = () => {
    if (para.length) blocks.push({ level: 0, text: para.join(" ") });
    para = [];
  };

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\t/g, "    ").trimEnd();
    const body = line.trimStart();
    const indent = line.length - body.length;
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    const li = body.match(/^(?:[-*•]|(\d+)[.)])\s+(.*)$/);
    if (!body) {
      flushPara();
      afterBlank = true;
      continue;
    }
    if (h) {
      flushPara();
      open = [];
      blocks.push({ level: h[1].length, text: h[2] });
    } else if (/^([-*_])\1{2,}$/.test(body)) {
      flushPara();
      open = [];
    } else if (li) {
      flushPara();
      const ordered = li[1] !== undefined;
      while (open.length > 1 && indent < open[open.length - 1].indent) open.pop();
      const top = open[open.length - 1];
      const deeper = !!top && indent >= top.indent + 2;
      if (top && !deeper && top.ordered === ordered) {
        top.items.push([li[2]]);
      } else {
        if (top && !deeper) open.pop();
        const list: List = { ordered, start: ordered ? Number(li[1]) : 1, indent, items: [[li[2]]] };
        const parent = open[open.length - 1];
        if (parent) parent.items[parent.items.length - 1].push(list);
        else blocks.push(list);
        open.push(list);
      }
    } else {
      // Indented text carries on the item it's under. Anything else ends the list.
      while (open.length && indent < open[open.length - 1].indent + 2) open.pop();
      const list = open[open.length - 1];
      if (list) {
        const item = list.items[list.items.length - 1];
        const last = item[item.length - 1];
        if (typeof last === "string" && !afterBlank) item[item.length - 1] = `${last} ${body}`;
        else item.push(body);
      } else {
        para.push(body);
      }
    }
    afterBlank = false;
  }
  flushPara();
  return blocks;
}

function renderList(list: List, key: number): ComponentChildren {
  const items = list.items.map((parts, i) => (
    <li key={i}>
      {parts.map((part, j) => (typeof part !== "string" ? renderList(part, j) : j ? <p key={j}>{inline(part)}</p> : inline(part)))}
    </li>
  ));
  return list.ordered ? (
    <ol key={key} start={list.start}>
      {items}
    </ol>
  ) : (
    <ul key={key}>{items}</ul>
  );
}

export function Markdown({ text }: { text: string }) {
  return (
    <div class="md">
      {parseMarkdown(text).map((block, i) => {
        if ("items" in block) return renderList(block, i);
        if (!block.level) return <p key={i}>{inline(block.text)}</p>;
        const Tag = `h${block.level + 2}` as "h3";
        return <Tag key={i}>{inline(block.text)}</Tag>;
      })}
    </div>
  );
}
