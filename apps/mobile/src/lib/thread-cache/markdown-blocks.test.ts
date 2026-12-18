import { describe, expect, it } from "vitest";
import { parseMarkdownBlocks, parseMarkdownSpans } from "./markdown-blocks";

describe("parseMarkdownBlocks", () => {
  it("splits prose, headings, lists, quotes, tables, and fences", () => {
    expect(
      parseMarkdownBlocks(
        [
          "First line",
          "second line",
          "",
          "## Done ##",
          "- one",
          "  2. nested",
          "> quoted",
          "| a | b |",
          "|---|---|",
          "```ts",
          "# not a heading",
          "",
          "- not a list",
          "```",
          "After",
        ].join("\n"),
      ),
    ).toEqual([
      { kind: "paragraph", text: "First line second line" },
      { kind: "heading", text: "Done" },
      { kind: "list-item", marker: "•", indent: 0, text: "one" },
      { kind: "list-item", marker: "2.", indent: 1, text: "nested" },
      { kind: "quote", text: "quoted" },
      { kind: "code", text: "| a | b |\n|---|---|" },
      { kind: "code", text: "# not a heading\n\n- not a list" },
      { kind: "paragraph", text: "After" },
    ]);
  });

  it("keeps the text of a fence that was cut off", () => {
    expect(parseMarkdownBlocks("```\nhalf")).toEqual([
      { kind: "code", text: "half" },
    ]);
  });
});

describe("parseMarkdownSpans", () => {
  it("marks emphasis and leaves names and arithmetic alone", () => {
    expect(parseMarkdownSpans("_so_ *this* a_b_c 2*3*4 * x *")).toEqual([
      { text: "so", style: "emphasis" },
      { text: " ", style: "plain" },
      { text: "this", style: "emphasis" },
      { text: " a_b_c 2*3*4 * x *", style: "plain" },
    ]);
  });

  it("marks strong, code, and links and leaves the rest as written", () => {
    expect(
      parseMarkdownSpans(
        "a **b** `c*d` [e](https://f.test/g) 2 * 3 snake_case",
      ),
    ).toEqual([
      { text: "a ", style: "plain" },
      { text: "b", style: "strong" },
      { text: " ", style: "plain" },
      { text: "c*d", style: "code" },
      { text: " ", style: "plain" },
      { text: "e", style: "link", url: "https://f.test/g" },
      { text: " 2 * 3 snake_case", style: "plain" },
    ]);
  });
});
