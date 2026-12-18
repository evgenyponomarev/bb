export type MarkdownBlock =
  | { kind: "paragraph"; text: string }
  | { kind: "heading"; text: string }
  | { kind: "list-item"; marker: string; indent: number; text: string }
  | { kind: "quote"; text: string }
  | { kind: "code"; text: string };

export interface MarkdownSpan {
  text: string;
  style: "plain" | "strong" | "emphasis" | "code" | "link";
  url?: string;
}

const FENCE = /^\s*(`{3,}|~{3,})/u;
const HEADING = /^#{1,6}\s+(.*?)\s*#*$/u;
const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/u;
const QUOTE = /^\s*>\s?(.*)$/u;
const TABLE_ROW = /^\s*\|.*\|\s*$/u;
const INLINE =
  /`([^`\n]+)`|\*\*([^*\n]+)\*\*|__([^_\n]+)__|\[([^\]\n]+)\]\(([^)\s]+)\)|(?<![\w*])\*([^*\s][^*\n]*)\*(?![\w*])|(?<!\w)_([^_\s][^_\n]*)_(?!\w)/gu;

export function parseMarkdownBlocks(text: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  let fence: { marker: string; lines: string[] } | null = null;
  let openParagraph = false;

  const extend = (kind: "paragraph" | "quote" | "code", line: string): void => {
    const last = blocks.at(-1);
    if (openParagraph && last?.kind === kind) {
      last.text += kind === "code" ? `\n${line}` : ` ${line.trim()}`;
    } else {
      blocks.push({ kind, text: line });
    }
    openParagraph = true;
  };

  for (const line of text.split(/\r?\n/u)) {
    const fenceMarker = FENCE.exec(line)?.[1];
    if (fence !== null) {
      if (fenceMarker?.startsWith(fence.marker)) {
        blocks.push({ kind: "code", text: fence.lines.join("\n") });
        fence = null;
      } else {
        fence.lines.push(line);
      }
      continue;
    }
    if (fenceMarker !== undefined) {
      fence = { marker: fenceMarker, lines: [] };
      openParagraph = false;
      continue;
    }
    if (line.trim().length === 0) {
      openParagraph = false;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading !== null) {
      blocks.push({ kind: "heading", text: heading[1] ?? "" });
      openParagraph = false;
      continue;
    }
    const item = LIST_ITEM.exec(line);
    if (item !== null) {
      const marker = item[2] ?? "-";
      blocks.push({
        kind: "list-item",
        marker: /\d/u.test(marker) ? marker : "•",
        indent: Math.min(Math.floor((item[1] ?? "").length / 2), 4),
        text: item[3] ?? "",
      });
      openParagraph = false;
      continue;
    }
    const quote = QUOTE.exec(line);
    if (quote !== null) {
      extend("quote", quote[1] ?? "");
      continue;
    }
    extend(TABLE_ROW.test(line) ? "code" : "paragraph", line);
  }
  if (fence !== null && fence.lines.length > 0) {
    blocks.push({ kind: "code", text: fence.lines.join("\n") });
  }
  return blocks;
}

export function parseMarkdownSpans(text: string): MarkdownSpan[] {
  const spans: MarkdownSpan[] = [];
  let end = 0;
  for (const match of text.matchAll(INLINE)) {
    if (match.index > end) {
      spans.push({ text: text.slice(end, match.index), style: "plain" });
    }
    const [whole, code, strong, strongAlt, label, url, emphasis, emphasisAlt] =
      match;
    if (code !== undefined) {
      spans.push({ text: code, style: "code" });
    } else if (label !== undefined && url !== undefined) {
      spans.push({ text: label, style: "link", url });
    } else if (emphasis !== undefined || emphasisAlt !== undefined) {
      spans.push({ text: emphasis ?? emphasisAlt ?? whole, style: "emphasis" });
    } else {
      spans.push({ text: strong ?? strongAlt ?? whole, style: "strong" });
    }
    end = match.index + whole.length;
  }
  if (end < text.length) spans.push({ text: text.slice(end), style: "plain" });
  return spans;
}
