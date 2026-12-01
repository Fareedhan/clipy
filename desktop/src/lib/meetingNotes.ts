/**
 * The meeting notes as the viewer shows them: the Markdown the model wrote,
 * split into headings, list items and paragraphs, each list item or
 * paragraph tied to its index in `noteLines` (what the notes' sources point
 * at) and each action item checkbox to its index (what
 * `set_meeting_action_done` takes). Mirrors `notes::parse` in
 * `crates/clipy-local-meetings`.
 */

export type NotesBlock =
  | { kind: "section"; text: string }
  | { kind: "topic"; text: string }
  | {
      kind: "item" | "paragraph";
      text: string;
      /** Index into `noteLines`, or null when the line is not one of them. */
      line: number | null;
      /** Set for an action item checkbox: its index among action items. */
      action: number | null;
      done: boolean;
    };

const NONE_LINES = new Set(["none", "none recorded", "nothing", "n/a", "no decisions", "no action items"]);

function isNoneLine(text: string): boolean {
  return NONE_LINES.has(text.replace(/\.+$/, "").trim().toLowerCase());
}

function bulletText(line: string): string | null {
  const match = /^(?:[-*•]\s+|\d+\.\s+)(.*)$/.exec(line.trimStart());
  return match ? match[1].trim() : null;
}

function checkbox(text: string): { text: string; checkbox: boolean; done: boolean } {
  const match = /^\[([ xX])\]\s+(.*)$/.exec(text);
  if (!match) return { text, checkbox: false, done: false };
  return { text: match[2].trim(), checkbox: true, done: match[1] !== " " };
}

function isActionHeading(heading: string): boolean {
  const lower = heading.toLowerCase();
  return lower.includes("action") || lower.includes("next step") || lower.includes("to-do");
}

export function notesBlocks(markdown: string, noteLines: readonly string[]): NotesBlock[] {
  const blocks: NotesBlock[] = [];
  let next = 0;
  let inActions = false;
  let actions = 0;
  for (const raw of markdown.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("## ")) {
      const text = line.slice(3).trim();
      inActions = isActionHeading(text);
      blocks.push({ kind: "section", text });
      continue;
    }
    if (line.startsWith("### ")) {
      blocks.push({ kind: "topic", text: line.slice(4).trim() });
      continue;
    }
    if (line.startsWith("#")) continue;
    const bullet = bulletText(line);
    const { text, checkbox: isCheckbox, done } = checkbox(bullet ?? line);
    if (!text || isNoneLine(text)) {
      blocks.push({ kind: bullet === null ? "paragraph" : "item", text: text || line, line: null, action: null, done: false });
      continue;
    }
    let index: number | null = null;
    const found = noteLines.indexOf(text, next);
    if (found !== -1) {
      index = found;
      next = found + 1;
    }
    const action = inActions && isCheckbox ? actions++ : null;
    blocks.push({ kind: bullet === null ? "paragraph" : "item", text, line: index, action, done });
  }
  return blocks;
}

/** `**bold**` spans, the one inline style the notes use. */
export function boldSpans(text: string): { text: string; bold: boolean }[] {
  const out: { text: string; bold: boolean }[] = [];
  const parts = text.split("**");
  // An odd count means every ** was paired.
  const paired = parts.length % 2 === 1;
  parts.forEach((part, index) => {
    if (!part) return;
    out.push({ text: part, bold: paired && index % 2 === 1 });
  });
  if (!paired) return [{ text, bold: false }];
  return out;
}

const SPEAKER_COLOURS = ["#2563eb", "#b45309", "#7c3aed", "#0f766e", "#be185d", "#4d7c0f", "#c2410c", "#0369a1"];

/** A stable colour per speaker id: "you" first, then p1, p2... in order. */
export function speakerColour(id: string): string {
  if (id === "you") return "#15803d";
  if (id === "others") return "#6b7280";
  const n = Number.parseInt(id.replace(/^p/, ""), 10);
  if (Number.isFinite(n) && n > 0) return SPEAKER_COLOURS[(n - 1) % SPEAKER_COLOURS.length];
  let hash = 0;
  for (const ch of id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return SPEAKER_COLOURS[hash % SPEAKER_COLOURS.length];
}
