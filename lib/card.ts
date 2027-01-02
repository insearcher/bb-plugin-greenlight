import {
  articles,
  clip,
  hideCredentials,
  sliceText,
  textOf,
  type Article,
  type Block,
  type RichText,
} from "./article.ts";
import type { Texts } from "./texts.ts";
import type { Comment, Request } from "./tracker.ts";

// The look of the cards. A card with an older one is changed in its place.
export const look = 2;
const requestText = 12_000;
const questionText = 4000;
// What the owner sees at once. A request that is only a little longer than its
// beginning is shown as a whole.
const shortText = 500;
const leadText = 350;

// What an agent may write for the card itself, see `bb greenlight ask`.
export const limits = { question: 160, text: 600, option: 40, options: 6 };
export type Form = { todo?: boolean; options?: string[] };

const bold = (text: RichText): Block => ({
  type: "paragraph",
  text: { type: "bold", text },
});
// It stands apart from the text below it.
const title = (text: RichText): Block => ({ type: "heading", size: 3, text });
const paragraph = (text: RichText): Block => ({ type: "paragraph", text });
const size = (block: Block): number => {
  switch (block.type) {
    case "divider":
      return 0;
    case "blockquote":
    case "details":
      return block.blocks.reduce((sum, b) => sum + size(b), 0);
    case "list":
      return block.items.reduce(
        (sum, i) => sum + i.blocks.reduce((n, b) => n + size(b), 0),
        0,
      );
    case "table":
      return block.cells
        .flat()
        .reduce((sum, cell) => sum + textOf(cell.text).length, 0);
    default:
      return textOf(block.text).length;
  }
};
const sum = (blocks: Block[]) => blocks.reduce((n, b) => n + size(b), 0);

function parse(text: string, limit: number) {
  if (!text.trim()) return { blocks: [], cut: false };
  const [first, ...others] = articles(clip(hideCredentials(text), limit));
  return {
    blocks: first.blocks,
    cut: text.length > limit || others.length > 0,
  };
}
const isTitle = (block: Block) =>
  block.type === "heading" ||
  block.type === "divider" ||
  (block.type === "paragraph" &&
    typeof block.text === "object" &&
    "type" in block.text &&
    block.text.type === "bold");
// The first blocks, or the first sentences of a long one.
function beginning(blocks: Block[]): Block[] {
  const taken: Block[] = [];
  let left = leadText;
  for (const block of blocks) {
    if (size(block) > left) break;
    left -= size(block);
    taken.push(block);
  }
  // A title without its text says nothing.
  if (taken.length < blocks.length)
    while (taken.length > 1 && isTitle(taken.at(-1)!)) taken.pop();
  if (!taken.every(isTitle)) return taken;
  const long = blocks[taken.length];
  if (!long || !("text" in long)) return taken;
  const text = textOf(long.text).slice(0, leadText);
  const sentence = [...text.matchAll(/[.!?…](?=\s)/gu)].at(-1)?.index;
  const end = sentence ? sentence + 1 : text.lastIndexOf(" ");
  return [
    ...taken,
    paragraph([
      sliceText(long.text, 0, end > 0 ? end : leadText),
      sentence ? " …" : "…",
    ]),
  ];
}

// The comment with the question, and what agents have written around it. With a
// form it is known. Otherwise a later note like “I answer for this task now”,
// often from another thread, is not the question.
function asked({ form, question, talk }: Request): [Comment, Comment[]] {
  const main =
    (!form && talk.findLast((c) => c.body.includes("?"))) ||
    (!form && talk.findLast((c) => c.threadId === talk[0].threadId)) ||
    question;
  return [main, talk.filter((c) => c !== main)];
}

// What the owner has to know comes first, everything else is one tap away. The
// text is only folded, never rewritten: the owner agrees to what the agent has
// written. The second version has no formatting.
export function cardOf(
  name: string,
  request: Request,
  t: Texts,
  // The group that has not taken the card.
  missed?: string,
): Article[] {
  const { task, files, form } = request;
  const [main, notes] = asked(request);
  const about = parse(task.description, requestText);
  const ask = parse(main.body, questionText);
  const extra = notes.map((c) => parse(c.body, questionText));
  const cut = [about, ask, ...extra].some((x) => x.cut);
  const names = files.map((f) => clip(hideCredentials(f.fileName), 100));
  const below = [
    ...(names.length ? [paragraph(t.filesFollow(names.join(", ")))] : []),
    ...(missed ? [paragraph(t.cameHome(missed))] : []),
  ];
  const [first, ...others] = ask.blocks;
  const head =
    form && first
      ? ["text" in first ? title(first.text) : first, ...others]
      : undefined;
  const fits = !head && !notes.length && sum(about.blocks) <= shortText;
  const brief = head || sum(ask.blocks) <= shortText;
  const rest: Block[] = [
    ...(head ? [title(name)] : []),
    ...(fits ? [] : about.blocks),
    ...(brief ? [] : [{ type: "divider" } as const, ...ask.blocks]),
    ...extra.flatMap((x) => [paragraph(t.added), ...x.blocks]),
  ];
  const own = [...(cut ? [bold(t.cut)] : []), paragraph(t.ownWords)];
  const shown = head ?? [
    title(name),
    ...(fits ? about.blocks : beginning(about.blocks)),
    ...(about.blocks.length ? [{ type: "divider" } as const] : []),
    ...(brief ? ask.blocks : beginning(ask.blocks)),
  ];
  const rich = [
    ...shown,
    ...below,
    ...(rest.length
      ? [
          {
            type: "details" as const,
            summary: notes.length ? t.moreAdded : t.more,
            blocks: [...rest, ...own],
          },
        ]
      : own),
  ];
  const all = [main.body, ...(head ? [name] : []), task.description];
  const long = [main.body, task.description].some(
    (s) => s.length > questionText,
  );
  const plain = [
    ...(head ? [] : [bold(name)]),
    ...(head ? all : [task.description, main.body])
      .concat(notes.map((c) => c.body))
      .filter((s) => s.trim())
      .map((s) => paragraph(clip(hideCredentials(s), questionText))),
    ...(long ? [bold(t.cut)] : []),
    ...below,
    paragraph(t.ownWords),
  ];
  return [rich, plain].map((blocks) => ({
    blocks,
    skip_entity_detection: true,
  }));
}

// Why this is not a card that one can read at a glance, for the agent.
export function complaint(text: string, { todo, options }: Form) {
  const length = (s: string) => Array.from(s).length;
  const body = text.trim();
  const [first] = body.split(/\n\s*\n|\n/);
  const unique = new Set(options);
  const long = options?.find((o) => length(o) > limits.option || !o.trim());
  if (length(first) > limits.question)
    return `The first line has ${length(first)} characters. Ask one question in at most ${limits.question}.`;
  if (!todo && !first.includes("?"))
    return "The first line is not a question. Begin with the one question the user has to answer.";
  if (length(body) > limits.text)
    return `The comment has ${length(body)} characters, and the limit is ${limits.text}. Leave what the user needs for the answer. Everything else belongs in the description of the task.`;
  if (/^(?:#|[-*+] |\d+[.)] |\||```)/m.test(body))
    return "Write plain sentences, without headings, lists, tables and code.";
  if (options && (unique.size < 2 || options.length > limits.options))
    return `Give from 2 to ${limits.options} options.`;
  if (options && unique.size < options.length)
    return "Two options are the same.";
  if (long !== undefined)
    return `An option is a button, so it has from 1 to ${limits.option} characters: “${clip(long, 60)}”.`;
}
