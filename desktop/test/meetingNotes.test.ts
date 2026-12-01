import { describe, expect, it } from "vitest";
import { boldSpans, notesBlocks, speakerColour } from "../src/lib/meetingNotes";

const MARKDOWN = [
  "## Summary",
  "The team set Q3 goals.",
  "",
  "## Decisions",
  "- None recorded.",
  "",
  "## Action items",
  "- [ ] **Maya**: Share the numbers (due Friday)",
  "- [x] **Unassigned**: Book the review",
  "",
  "## Discussion",
  "### Onboarding",
  "- Only a third share a recording in week one.",
].join("\n");

// What `notes::parse(..).lines` gives for the same Markdown.
const LINES = [
  "The team set Q3 goals.",
  "**Maya**: Share the numbers (due Friday)",
  "**Unassigned**: Book the review",
  "Only a third share a recording in week one.",
];

describe("notesBlocks", () => {
  it("ties lines to their index and checkboxes to their action index", () => {
    const blocks = notesBlocks(MARKDOWN, LINES);
    expect(blocks.map((b) => b.kind)).toEqual([
      "section",
      "paragraph",
      "section",
      "item",
      "section",
      "item",
      "item",
      "section",
      "topic",
      "item",
    ]);
    const lines = blocks.flatMap((b) => ("line" in b ? [b.line] : []));
    expect(lines).toEqual([0, null, 1, 2, 3]);
    const actions = blocks.flatMap((b) => ("action" in b && b.action !== null ? [[b.action, b.done]] : []));
    expect(actions).toEqual([
      [0, false],
      [1, true],
    ]);
  });

  it("leaves a line the parser did not list unlinked", () => {
    const blocks = notesBlocks("## Summary\nSomething new.", []);
    expect(blocks[1]).toMatchObject({ kind: "paragraph", line: null });
  });
});

describe("boldSpans", () => {
  it("splits paired bold markers and leaves an unpaired one as text", () => {
    expect(boldSpans("**Maya**: ship")).toEqual([
      { text: "Maya", bold: true },
      { text: ": ship", bold: false },
    ]);
    expect(boldSpans("2 ** 3")).toEqual([{ text: "2 ** 3", bold: false }]);
  });
});

describe("speakerColour", () => {
  it("is stable per speaker", () => {
    expect(speakerColour("p1")).toBe(speakerColour("p1"));
    expect(speakerColour("p1")).not.toBe(speakerColour("p2"));
    expect(speakerColour("you")).not.toBe(speakerColour("p1"));
  });
});
