import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  articles,
  clip,
  hideCredentials,
  literalArticle,
  webLink,
  type Article,
  type Block,
} from "./article.ts";
import { still } from "./still.ts";
import { store, type Row } from "./store.ts";
import {
  attachment,
  BotError,
  directMessages,
  failureCode,
  voice,
  type Api,
} from "./telegram.ts";
import type { Texts, Trouble } from "./texts.ts";
import { tracker, type Request, type TaskFile } from "./tracker.ts";

const poll = 30_000;
// BB may load the Tasks plugin a little later than this one.
const pollBroken = 5000;
// Minutes before a card that Telegram has not confirmed is sent again. After
// that once an hour: a lost card would leave the agent waiting for ever.
const pauses = [1, 5, 15];
const longPause = 60;
// How long to wait until BB Tasks notes that the agent has got the answer.
const receipts = [0, 500, 1000, 2000, 4000];
const maxShown = 10;
const maxFiles = 10;
const requestText = 12_000;
const questionText = 4000;
const answerText = 4000;

const positive = z.int().positive();
const press = z.object({
  id: z.string().min(1),
  data: z.string().regex(/^gl:(?:yes|no):[a-f0-9]{24}$/),
  from: z.object({ id: positive }),
  inline_message_id: z.never().optional(),
  message: z.object({
    message_id: positive,
    chat: z.object({ id: z.int(), type: z.literal("private") }),
  }),
});
const written = z.object({
  message_id: positive,
  from: z.object({ id: positive, is_bot: z.literal(false) }),
  chat: z.object({ id: z.int(), type: z.literal("private") }),
  text: z.string().optional(),
  voice: voice.optional(),
  forward_origin: z.never().optional(),
  reply_to_message: z.object({ message_id: z.int() }),
});
type Voice = z.infer<typeof voice>;

// Requests of agents from the queue in BB Tasks, in the owner's dialog with
// the bot. The task owns the decision: an answer becomes the owner's comment
// there, and BB Tasks passes it to the agent who asked.
export type Approvals = ReturnType<typeof approvals>;
export function approvals(
  bb: BbPluginApi,
  ownerId: number,
  api: Api,
  lifetime: AbortSignal,
  options: {
    texts: () => Texts;
    // The prefix of a project in BB Tasks, or the key of a single task.
    queue: () => string;
    silent: () => boolean;
    address: () => string | undefined;
    transcribe: (item: Voice) => Promise<string | undefined>;
  },
) {
  const db = store(bb);
  const dm = directMessages(api, ownerId, lifetime);
  const { look, comments, queued, answer, read, trouble } = tracker(
    bb,
    lifetime,
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | undefined;
  let problem: Trouble | undefined;
  lifetime.addEventListener("abort", () => clearTimeout(timer), { once: true });

  const bold = (text: string): Block => ({
    type: "paragraph",
    text: { type: "bold", text },
  });
  const paragraph = (text: string): Block => ({ type: "paragraph", text });
  const names = (files: TaskFile[]) =>
    files.map((f) => clip(hideCredentials(f.fileName), 100)).join(", ");
  function link({ name }: Row) {
    const [key] = name.split(" ");
    const base = webLink(options.address() ?? "");
    const url = base && new URL("/plugins/tasks/tasks/task/" + key, base).href;
    return url ? [[{ text: options.texts().open, url }]] : [];
  }

  function view(row: Row, { task, question, files }: Request) {
    const t = options.texts();
    const part = (value: string, limit: number) => {
      const pages = articles(clip(hideCredentials(value), limit));
      return {
        blocks: pages[0].blocks,
        cut: value.length > limit || pages.length > 1,
      };
    };
    const about = task.description.trim()
      ? part(task.description, requestText)
      : undefined;
    const ask = part(question.body, questionText);
    const notes = [
      ...(about?.cut || ask.cut ? [bold(t.cut)] : []),
      ...(files.length
        ? [paragraph(t.filesFollow(names(files.slice(0, maxFiles))))]
        : []),
      paragraph(t.ownWords),
    ];
    const rich: Article = {
      blocks: [
        bold(row.name),
        ...(about?.blocks ?? []),
        { type: "divider" },
        ...ask.blocks,
        ...notes,
      ],
      skip_entity_detection: true,
    };
    // The same request without any formatting.
    const plain: Article = {
      blocks: [
        bold(row.name),
        ...[task.description, question.body]
          .filter((s) => s.trim())
          .map((s) => paragraph(clip(hideCredentials(s), questionText))),
        ...(task.description.length > questionText ||
        question.body.length > questionText
          ? [bold(t.cut)]
          : []),
        paragraph(t.ownWords),
      ],
      skip_entity_detection: true,
    };
    const button = (choice: "yes" | "no") => ({
      text: t[choice],
      callback_data: "gl:" + choice + ":" + row.id,
      style: choice === "yes" ? "success" : "danger",
    });
    const buttons = [[button("yes"), button("no")]];
    const card = (rich_message: Article, rows: object[][]) => ({
      rich_message,
      reply_markup: { inline_keyboard: [...buttons, ...rows] },
      ...(options.silent() && { disable_notification: true }),
    });
    // Telegram may dislike the address of this BB or something in the text.
    // Neither is a reason to leave the agent without an answer.
    return [card(rich, link(row)), card(rich, []), card(plain, [])];
  }
  async function deliver(row: Row, now: Request) {
    const [first, ...others] = view(row, now);
    let body = first;
    for (;;)
      try {
        return await dm("sendRichMessage", body);
      } catch (error) {
        const next = others.shift();
        if (!next || !(error instanceof BotError) || error.code !== 400)
          throw error;
        body = next;
      }
  }

  const remove = (card: number) =>
    api("deleteMessage", { chat_id: ownerId, message_id: card }).catch(
      () => {},
    );
  async function say(text: string, reply?: number) {
    await dm("sendRichMessage", {
      ...(reply && {
        reply_parameters: {
          message_id: reply,
          allow_sending_without_reply: true,
        },
      }),
      rich_message: literalArticle(text),
    });
  }
  function finish(id: string) {
    const { answer: _, ...row } = db.get(id)!;
    db.save({ ...row, state: "closed", due: Date.now() });
  }
  async function note(id: string, ...lines: string[]) {
    const row = db.get(id)!;
    if (!row.card) return;
    const edit = (rows: object[][]) =>
      dm("editMessageText", {
        message_id: row.card,
        rich_message: {
          blocks: [
            bold(row.name),
            ...lines.map((text) => paragraph(hideCredentials(text))),
          ],
          skip_entity_detection: true,
        },
        reply_markup: { inline_keyboard: rows },
      });
    await edit(link(row))
      .catch((error) => {
        if (failureCode(error) === "400") return edit([]);
      })
      .catch(() => {});
  }
  async function close(id: string, ...lines: string[]) {
    finish(id);
    await note(id, ...lines);
  }
  const outdated = (now?: Request) =>
    now ? options.texts().changed : options.texts().answered;

  // The files are part of what the owner approves.
  async function attach(id: string, card: number, files: TaskFile[]) {
    const lost = files.slice(maxFiles);
    for (const item of files.slice(0, maxFiles)) {
      if (db.get(id)!.state !== "shown") return;
      try {
        const { method, ...media } = attachment(
          item.fileName,
          await read(item, lifetime),
        );
        const place = {
          disable_notification: true,
          reply_parameters: {
            message_id: card,
            allow_sending_without_reply: true,
          },
        };
        const thumbnail =
          method === "sendVideo" && (await still(media.file, lifetime));
        const message = await dm(method, {
          ...media,
          ...(thumbnail && { thumbnail }),
          ...place,
        }).catch((error) => {
          // A video that Telegram refuses can still be downloaded.
          if (method !== "sendVideo" || failureCode(error) !== "400")
            throw error;
          return dm("sendDocument", { file: media.file, ...place });
        });
        const row = db.get(id)!;
        db.save({ ...row, files: [...(row.files ?? []), message] });
      } catch {
        lifetime.throwIfAborted();
        lost.push(item);
      }
    }
    if (lost.length) await say(options.texts().filesLost(names(lost)), card);
  }

  async function show(id: string) {
    const now = await look(db.get(id)!.task);
    // The owner may have pressed a copy of the card meanwhile.
    const row = db.get(id)!;
    if (row.state !== "wait") return;
    if (now?.version !== row.request) return close(id, outdated(now));
    // A second copy does no harm, because only the first answer counts. The
    // attempt is saved before it.
    const tries = (row.tries ?? 0) + 1;
    const pause = pauses[tries - 1] ?? longPause;
    db.save({ ...row, tries, due: Date.now() + pause * 60_000 });
    let card: number;
    try {
      card = await deliver(row, now);
    } catch (error) {
      lifetime.throwIfAborted();
      bb.log.warn(
        "A card did not reach Telegram: " +
          failureCode(error) +
          ", next attempt in " +
          pause +
          " min",
      );
      return;
    }
    const last = db.get(id)!;
    if (last.state !== "wait") return void (await remove(card));
    db.save({ ...last, card, state: "shown" });
    await attach(id, card, now.files);
  }

  // BB Tasks notes on the comment itself whether the agent has got it.
  async function received(taskId: string, commentId: string) {
    for (const ms of receipts) {
      await new Promise((done) => setTimeout(done, ms));
      if (lifetime.aborted) return true;
      const all = await comments(taskId).catch(() => []);
      if (all.find((c) => c.id === commentId)?.notifiedCount) return true;
    }
    return false;
  }
  // The press and the timer may both find the same saved answer.
  const busy = new Set<string>();
  async function submit(id: string) {
    const row = db.get(id)!;
    const { task, answer: value } = row;
    if (row.state !== "sending" || !value || busy.has(id)) return;
    busy.add(id);
    const t = options.texts();
    try {
      let comment = (await comments(task)).at(-1);
      // After a restart BB may already have this very answer. Otherwise the
      // owner answers exactly the request on the card, or nothing happens.
      if (comment?.kind !== "user" || comment.body !== value) {
        const now = await look(task);
        if (now?.version !== row.request)
          return await close(id, t.notSent(clip(value, 500)), outdated(now));
        comment = await answer(task, value);
      }
      finish(id);
      await note(
        id,
        "→ " + clip(value, 1000),
        (await received(task, comment.id)) ? t.passed : t.notPassed,
      );
    } catch {
      lifetime.throwIfAborted();
      if (db.get(id)!.state !== "sending") return;
      bb.log.warn("BB Tasks did not accept an answer.");
      const { answer: _, ...rest } = db.get(id)!;
      db.save({ ...rest, state: "shown" });
      await say(t.refused, row.card);
    } finally {
      busy.delete(id);
    }
  }

  async function work() {
    for (const { id } of db.in("sending")) await submit(id);
    let shown = 0;
    for (const { id, task, request } of db.in("shown")) {
      const now = await look(task);
      // The owner may have pressed a button meanwhile.
      if (db.get(id)!.state !== "shown") continue;
      if (now?.version === request) shown++;
      else await close(id, outdated(now));
    }
    const queue = options.queue();
    const asked = new Set<string>();
    for (const { id } of queue ? await queued(queue) : []) {
      const now = await look(id);
      if (!now) continue;
      const { key, title } = now.task;
      const name = clip(hideCredentials(key + " · " + title), 300);
      db.add(now.version, { task: id, name });
      asked.add(now.version);
    }
    for (const { id } of db.in("wait")) {
      const row = db.get(id)!;
      if (row.state !== "wait") continue;
      if (!asked.has(row.request)) finish(id);
      else if (row.due <= Date.now() && shown++ < maxShown) await show(id);
    }
    db.purge();
  }
  function tick(): Promise<void> {
    clearTimeout(timer);
    running ??= work()
      .then(
        () => {
          problem = undefined;
        },
        async (error) => {
          if (lifetime.aborted) return;
          const next = await trouble(error);
          if (next !== problem) bb.log.warn("The queue is not read: " + next);
          problem = next;
        },
      )
      .finally(() => {
        running = undefined;
        if (lifetime.aborted) return;
        timer = setTimeout(() => void tick(), problem ? pollBroken : poll);
        timer.unref();
      });
    return running;
  }

  // Record the answer before anything is sent.
  function accept(row: Row, value: string) {
    db.save({ ...row, answer: value, state: "sending" });
    return () => submit(row.id);
  }

  return {
    tick,
    status: (): { trouble?: Trouble; open: number; unsent: number } => ({
      trouble: options.queue() ? problem : undefined,
      open: db.in("shown").length,
      unsent: db.in("wait").filter((row) => row.tries).length,
    }),
    // Telegram answers again, or the owner has unblocked the bot.
    async retry() {
      for (const row of db.in("wait")) db.save({ ...row, due: Date.now() });
      await running;
      await tick();
    },
    click(raw: unknown) {
      const c = press.safeParse(raw).data;
      if (!c) return;
      const [, choice, id] = c.data.split(":") as [
        string,
        "yes" | "no",
        string,
      ];
      const row = db.get(id);
      let run: (() => Promise<void>) | undefined;
      let spare: number | undefined;
      // Only the owner has seen the random ID. Any copy of the card with it is
      // genuine, also one that Telegram has not confirmed.
      if (
        c.from.id === ownerId &&
        c.message.chat.id === ownerId &&
        (row?.state === "shown" || (row?.state === "wait" && row.tries))
      ) {
        const card = c.message.message_id;
        if (row.card !== card) spare = row.card;
        run = accept({ ...row, card }, options.texts()[choice]);
      }
      return async () => {
        await api("answerCallbackQuery", {
          callback_query_id: c.id,
          ...(!run && { text: options.texts().closed }),
        }).catch(() => {});
        if (spare) await remove(spare);
        await run?.();
      };
    },
    // The owner's own words, written or spoken in reply to a card or its file.
    reply(raw: unknown) {
      const m = written.safeParse(raw).data;
      if (!m || m.from.id !== ownerId || m.chat.id !== ownerId) return;
      const text = m.text?.trim();
      if ((!text && !m.voice) || text?.startsWith("/")) return;
      const replied = m.reply_to_message.message_id;
      const row = (["shown", "sending", "closed"] as const)
        .flatMap(db.in)
        .find((r) => r.card === replied || r.files?.includes(replied));
      if (!row) return;
      const t = options.texts();
      const refuse = (why: string) => () => say(why, m.message_id);
      const take = (value: string) => {
        const now = db.get(row.id);
        if (now?.state !== "shown") return refuse(t.late);
        return value.length > answerText
          ? refuse(t.tooLong)
          : accept(now, value);
      };
      if (text || row.state !== "shown") return take(text ?? "");
      return async () => {
        const heard = await options.transcribe(m.voice!).catch(() => undefined);
        await (heard ? take(heard) : refuse(t.unheard))();
      };
    },
  };
}
