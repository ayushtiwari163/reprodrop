/**
 * Atlassian Document Format builders.
 * Reference: https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/
 * Root: { version: 1, type: "doc", content: [...] }. Text nodes must not be empty.
 */

export interface AdfMark {
  type: "strong" | "code" | "em" | "link";
  attrs?: { href: string };
}

export interface AdfNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: AdfNode[];
  text?: string;
  marks?: AdfMark[];
}

export interface AdfDocument {
  version: 1;
  type: "doc";
  content: AdfNode[];
}

/** Jira rejects text nodes with empty strings, so callers get `[]` for empty input. */
export function text(value: string, marks?: AdfMark[]): AdfNode[] {
  if (!value) return [];
  return [{ type: "text", text: value, ...(marks?.length ? { marks } : {}) }];
}

export function strong(value: string): AdfNode[] {
  return text(value, [{ type: "strong" }]);
}

export function code(value: string): AdfNode[] {
  return text(value, [{ type: "code" }]);
}

export function link(value: string, href: string): AdfNode[] {
  return text(value, [{ type: "link", attrs: { href } }]);
}

export function paragraph(...inline: AdfNode[][]): AdfNode {
  return { type: "paragraph", content: inline.flat() };
}

export function heading(level: 1 | 2 | 3 | 4 | 5 | 6, value: string): AdfNode {
  return { type: "heading", attrs: { level }, content: text(value) };
}

export function bulletList(items: AdfNode[][]): AdfNode {
  return {
    type: "bulletList",
    content: items.map((inline) => ({ type: "listItem", content: [paragraph(inline)] })),
  };
}

export function orderedList(items: AdfNode[][]): AdfNode {
  return {
    type: "orderedList",
    attrs: { order: 1 },
    content: items.map((inline) => ({ type: "listItem", content: [paragraph(inline)] })),
  };
}

/** Code block content must be text nodes without marks. */
export function codeBlock(value: string, language = "text"): AdfNode {
  return { type: "codeBlock", attrs: { language }, content: text(value) };
}

export function rule(): AdfNode {
  return { type: "rule" };
}

export function doc(content: AdfNode[]): AdfDocument {
  return { version: 1, type: "doc", content };
}

/** Converts plain multi-line text into paragraphs. */
export function paragraphsFromText(value: string): AdfNode[] {
  return value
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => paragraph(text(block)));
}

/** Rough size check so we can stay under Jira's 32,767 character description limit. */
export function adfTextLength(node: AdfNode | AdfDocument): number {
  let total = "text" in node && typeof node.text === "string" ? node.text.length : 0;
  for (const child of node.content ?? []) total += adfTextLength(child);
  return total;
}
