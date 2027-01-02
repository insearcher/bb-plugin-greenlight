import {
  Lexer,
  walkTokens,
  type Token,
  type MarkedToken,
  type Tokens,
} from "marked";

// https://core.telegram.org/bots/api#rich-message-limits
// Telegram counts the rendered Unicode characters, not the Markdown bytes.
const articleLimit = 32_768;
const blockLimit = 500;
const columnLimit = 20;
export type RichText =
  | string
  | RichText[]
  | { type: "bold" | "italic" | "strikethrough" | "code"; text: RichText }
  | { type: "url"; text: RichText; url: string };
type Cell = {
  text: RichText;
  is_header?: true;
  align: "left" | "center" | "right";
  valign: "top";
};
type Item = {
  blocks: Block[];
  type?: "1";
  value?: number;
  has_checkbox?: true;
  is_checked?: true;
};
export type Block =
  | { type: "paragraph"; text: RichText }
  | { type: "heading"; size: number; text: RichText }
  | { type: "pre"; language?: string; text: RichText }
  | { type: "divider" }
  | { type: "blockquote"; blocks: Block[] }
  | { type: "details"; summary: RichText; blocks: Block[] }
  | { type: "list"; items: Item[] }
  | { type: "table"; cells: Cell[][]; is_bordered: true; is_striped: true };
export type Article = { blocks: Block[]; skip_entity_detection?: true };

const length = (s: string) => Array.from(s).length;
export function textOf(value: RichText): string {
  if (typeof value === "string") return value;
  return Array.isArray(value) ? value.map(textOf).join("") : textOf(value.text);
}

// Build only the text subset of InputRichBlock. Raw Markdown/HTML can otherwise
// instruct Telegram to fetch arbitrary media, add buttons or mention users by ID.
function inline(tokens: Token[], depth: number): RichText {
  const values: RichText[] = [];
  for (const token of tokens as MarkedToken[]) {
    if (depth >= 15) {
      values.push(token.raw);
      continue;
    }
    switch (token.type) {
      case "strong":
      case "em":
      case "del":
        values.push({
          type:
            token.type === "strong"
              ? "bold"
              : token.type === "em"
                ? "italic"
                : "strikethrough",
          text: inline(token.tokens, depth + 1),
        });
        break;
      case "codespan":
        values.push({ type: "code", text: token.text });
        break;
      case "link": {
        const url = webLink(token.href);
        if (!url && "local" in token) {
          values.push(inline(token.tokens, depth + 1));
          break;
        }
        values.push(
          url && token.text.trim()
            ? { type: "url", url, text: inline(token.tokens, depth + 1) }
            : token.raw,
        );
        break;
      }
      case "br":
        values.push("\n");
        break;
      case "text":
      case "escape": {
        // Escaped punctuation in a link label is still one plain text run.
        const last = values.at(-1);
        if (typeof last === "string")
          values[values.length - 1] = last + token.text;
        else values.push(token.text);
        break;
      }
      case "checkbox":
        break;
      default:
        values.push(token.raw);
    }
  }
  return values.length === 1 ? values[0] : values.length ? values : "";
}

// Preserve nested styling and links when a single paragraph or code block is
// longer than an entire article. Offsets here are JS indices at safe boundaries.
export function sliceText(
  value: RichText,
  start: number,
  end: number,
): RichText {
  if (typeof value === "string") return value.slice(start, end);
  if (!Array.isArray(value))
    return { ...value, text: sliceText(value.text, start, end) };
  const out: RichText[] = [];
  for (const part of value) {
    if (end <= 0) break;
    const size = textOf(part).length;
    if (start < size) out.push(sliceText(part, Math.max(start, 0), end));
    start -= size;
    end -= size;
  }
  return out.length === 1 ? out[0] : out;
}

function splitText(value: RichText): RichText[] {
  const full = textOf(value);
  if (full.length <= articleLimit) return full.trim() ? [value] : [];
  const chars = Array.from(full);
  const out: RichText[] = [];
  let pos = 0;
  for (let i = 0; i < chars.length;) {
    let end = Math.min(i + articleLimit, chars.length);
    if (end < chars.length) {
      for (let j = end - 1; j > i + articleLimit / 2; j--) {
        if (chars[j] === "\n" || chars[j] === " ") {
          end = j + 1;
          break;
        }
      }
    }
    const chunk = chars.slice(i, end).join("");
    if (chunk.trim()) out.push(sliceText(value, pos, pos + chunk.length));
    pos += chunk.length;
    i = end;
  }
  return out;
}

type Cost = { chars: number; blocks: number };
function rowCost(row: Cell[]): Cost {
  return {
    blocks: 1,
    chars: row.reduce((sum, cell) => sum + length(textOf(cell.text)), 0),
  };
}
function itemCost(item: Item): Cost {
  return total(item.blocks, blockCost);
}
function total<T>(rows: T[], cost: (row: T) => Cost): Cost {
  const sum = { blocks: 1, chars: 0 };
  for (const row of rows) {
    const next = cost(row);
    sum.blocks += next.blocks;
    sum.chars += next.chars;
  }
  return sum;
}
function blockCost(block: Block): Cost {
  switch (block.type) {
    case "table":
      return total(block.cells, rowCost);
    case "list":
      return total(block.items, itemCost);
    case "blockquote":
    case "details":
      return total(block.blocks, blockCost);
    case "divider":
      return { blocks: 1, chars: 0 };
    default:
      return { blocks: 1, chars: length(textOf(block.text)) };
  }
}

// Pack whole blocks when possible. A table repeats its header on every page.
function pages<T>(rows: T[], cost: (row: T) => Cost, base: Cost): T[][] {
  const result: T[][] = [];
  let page: T[] = [];
  let { chars, blocks } = base;
  for (const row of rows) {
    const next = cost(row);
    if (
      chars + next.chars > articleLimit ||
      blocks + next.blocks > blockLimit
    ) {
      if (
        base.chars + next.chars > articleLimit ||
        base.blocks + next.blocks > blockLimit
      )
        throw Error("Oversized nested block");
      result.push(page);
      page = [];
      ({ chars, blocks } = base);
    }
    page.push(row);
    chars += next.chars;
    blocks += next.blocks;
  }
  if (page.length) result.push(page);
  return result;
}

function table(token: Tokens.Table, depth: number): Block[] {
  const cell = (c: Tokens.TableCell): Cell => ({
    text: inline(c.tokens, depth + 2),
    ...(c.header && { is_header: true }),
    align: c.align ?? "left",
    valign: "top",
  });
  const result: Block[] = [];
  for (let offset = 0; offset < token.header.length; offset += columnLimit) {
    const columns = (row: Tokens.TableCell[]) =>
      row.slice(offset, offset + columnLimit).map(cell);
    const header = columns(token.header);
    const rows = token.rows.map(columns);
    const base = { chars: rowCost(header).chars, blocks: 2 };
    if (base.chars > articleLimit) throw Error("Oversized header");
    for (const page of rows.length ? pages(rows, rowCost, base) : [[]])
      result.push({
        type: "table",
        cells: [header, ...page],
        is_bordered: true,
        is_striped: true,
      });
  }
  return result;
}

function literalBlocks(text: string): Block[] {
  return splitText(text).map((text) => ({ type: "paragraph", text }));
}
function blocks(tokens: Token[], depth = 1): Block[] {
  const out: Block[] = [];
  const container = { blocks: 1, chars: 0 };
  for (const token of tokens as MarkedToken[]) {
    if (
      token.type === "space" ||
      token.type === "def" ||
      token.type === "checkbox"
    )
      continue;
    if (depth >= 14) {
      out.push(...literalBlocks(token.raw));
      continue;
    }
    try {
      switch (token.type) {
        case "hr":
          out.push({ type: "divider" });
          break;
        case "code":
          for (const text of splitText(token.text))
            out.push({
              type: "pre",
              text,
              language: token.lang?.match(/^[\w+.-]+/)?.[0],
            });
          break;
        case "table":
          out.push(...table(token, depth));
          break;
        case "list": {
          const items = token.items.map((item, index): Item => ({
            blocks: blocks(item.tokens, depth + 2),
            ...(token.ordered && {
              type: "1",
              value: Number(token.start) + index,
            }),
            ...(item.task && { has_checkbox: true }),
            ...(item.checked && { is_checked: true }),
          }));
          if (items.some((item) => !item.blocks.length))
            throw Error("Empty item");
          for (const page of pages(items, itemCost, container))
            out.push({ type: "list", items: page });
          break;
        }
        case "blockquote":
          for (const page of pages(
            blocks(token.tokens, depth + 1),
            blockCost,
            container,
          ))
            out.push({ type: "blockquote", blocks: page });
          break;
        case "heading":
        case "paragraph":
        case "text":
          for (const text of splitText(
            token.tokens ? inline(token.tokens, depth) : token.text,
          ))
            out.push(
              token.type === "heading"
                ? { type: "heading", size: token.depth, text }
                : { type: "paragraph", text },
            );
          break;
        default:
          out.push(...literalBlocks(token.raw));
      }
    } catch {
      // A single row or deeply nested item may exceed Telegram's limits.
      // Keep that source intact as literal text, without losing the rest.
      out.push(...literalBlocks(token.raw));
    }
  }
  return out;
}

// One or more messages with the same content as the Markdown.
export function articles(
  markdown: string,
  prepare?: (token: Token) => void,
): Article[] {
  const raw = markdown.replace(/\r\n?/g, "\n").trim() || "…";
  let content: Block[];
  try {
    const tokens = Lexer.lex(raw, { gfm: true });
    if (prepare) walkTokens(tokens, prepare);
    content = blocks(tokens);
  } catch {
    content = [];
  }
  const packed = pages(content, blockCost, { chars: 0, blocks: 0 }).filter(
    (page) => page.some((block) => blockCost(block).chars > 0),
  );
  // A standalone Markdown separator, empty fence or reference definition
  // is still a text. Avoid submitting an empty message to Telegram.
  const rest = prepare ? [[]] : literalBlocks(raw).map((b) => [b]);
  return (packed.length ? packed : rest).map((blocks) => ({
    blocks,
    skip_entity_detection: true,
  }));
}

// What an agent writes for the chat of BB, outside of BB: a link to a file or a
// thread opens nothing, so only its label stays, and embedded pages go.
const outside = (thread: string) => (token: Token) => {
  if (token.type === "link" && !webLink(token.href))
    Object.assign(token, { local: true });
  else if (token.type === "code" && /^inline-vis\b/.test(token.lang ?? ""))
    token.text = "";
  else if (token.type === "text" && !token.tokens)
    token.text = token.text.replace(
      /@thread:thr_\w+(?:#msg=\d+)?/g,
      () => thread,
    );
};
// The beginning of such a text, cut between two blocks if possible.
export function beginning(markdown: string, limit: number, thread: string) {
  // A directive is a line of its own, but not inside of a code block.
  const text = markdown
    .replace(/\r\n?/g, "\n")
    .split(/^(```[^]*?^```|~~~[^]*?^~~~)/m)
    .map((part, i) =>
      i % 2 ? part : part.replace(/^::[\w-]+\{[^\n]*\}[ \t]*$/gm, ""),
    )
    .join("");
  const [{ blocks }, ...others] = articles(text, outside(thread));
  // All of it was something to look at in BB.
  if (!blocks.length || !text.trim()) return { blocks: [], cut: true };
  const taken: Block[] = [];
  let left = limit;
  for (const block of blocks) {
    const { chars } = blockCost(block);
    if (chars > left) {
      if (!taken.length)
        taken.push(
          block.type === "paragraph" || block.type === "pre"
            ? { ...block, text: sliceText(block.text, 0, limit) }
            : { type: "paragraph", text: clip(wordsOf(block), limit) },
        );
      return { blocks: taken, cut: true };
    }
    left -= chars;
    taken.push(block);
  }
  return { blocks: taken, cut: others.length > 0 };
}
function wordsOf(block: Block): string {
  switch (block.type) {
    case "divider":
      return "";
    case "blockquote":
    case "details":
      return block.blocks.map(wordsOf).join(" ");
    case "list":
      return block.items.flatMap((i) => i.blocks.map(wordsOf)).join(" ");
    case "table":
      return block.cells
        .flat()
        .map((cell) => textOf(cell.text))
        .join(" ");
    default:
      return textOf(block.text);
  }
}
// One line that tells what a text is about.
export const gist = (markdown: string, limit: number, thread: string) =>
  clip(
    beginning(markdown, limit, thread)
      .blocks.map(wordsOf)
      .join(" ")
      .replace(/\s+/gu, " ")
      .trim(),
    limit,
  );

// Untrusted text as it is, without links or mentions.
export function literalArticle(text: string): Article {
  return { blocks: [{ type: "paragraph", text }], skip_entity_detection: true };
}

// Links are opened only when they are plain web addresses.
export function webLink(raw: string) {
  if (!/^https?:\/\//i.test(raw) || /[\s\u0000-\u001f\\]/.test(raw)) return;
  try {
    const url = new URL(raw);
    if (!url.username && !url.password) return url.href;
  } catch {
    /* Leave malformed Markdown visible. */
  }
}

export function clip(s: string, n: number) {
  return s.length <= n
    ? s
    : s.slice(0, n - 1).replace(/[\uD800-\uDBFF]$/, "") + "…";
}

const credentials =
  /-----BEGIN [\w ]*PRIVATE KEY-----[\s\S]*?(?:-----END [\w ]*PRIVATE KEY-----|$)|\b(?:bot)?\d{6,}:[\w-]{30,}|\bsk-[\w-]{20,}|\bgh[pousr]_\w{20,}|\bAKIA[0-9A-Z]{16}\b|\bBearer\s+[\w.~+/-]{16,}=*/gu;
// Agents are told to keep secrets out of requests. This is the second net.
export const hideCredentials = (text: string) =>
  text.replace(credentials, "[…]");
