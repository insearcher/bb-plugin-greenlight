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
import { handover } from "./handover.ts";
import { placeOf, type Room, type Rooms } from "./rooms.ts";
import { still } from "./still.ts";
import { store, type Row } from "./store.ts";
import {
  attachment,
  BotError,
  failureCode,
  firstAccepted,
  messages,
  refused,
  voice,
  type Api,
  type Place,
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
// In the owner's dialog and in every group or topic of its own.
const maxShown = 10;
// A topic disappears together with its cards, and Telegram does not tell. So
// the cards in groups are looked at from time to time.
const checkPause = 5 * 60_000;
const maxFiles = 10;
const requestText = 12_000;
const questionText = 4000;
const answerText = 4000;

const positive = z.int().positive();
const chat = z.object({
  id: z.int(),
  type: z.enum(["private", "group", "supergroup"]),
});
const press = z.object({
  id: z.string().min(1),
  data: z.string().regex(/^gl:(?:yes|no):[a-f0-9]{24}$/),
  from: z.object({ id: positive }),
  inline_message_id: z.never().optional(),
  message: z.object({
    message_id: positive,
    chat,
    message_thread_id: positive.optional(),
    is_topic_message: z.boolean().optional(),
  }),
});
const written = z.object({
  message_id: positive,
  from: z.object({ id: positive, is_bot: z.boolean() }),
  chat,
  // Anonymous administrators write on behalf of the group, others may write on
  // behalf of their channel. Then `from` is not a person.
  sender_chat: z.unknown().optional(),
  message_thread_id: positive.optional(),
  is_topic_message: z.boolean().optional(),
  text: z.string().optional(),
  voice: voice.optional(),
  forward_origin: z.never().optional(),
  reply_to_message: z.object({
    message_id: z.int(),
    from: z.object({ id: positive }).optional(),
    reply_markup: z
      .object({
        inline_keyboard: z.array(
          z.array(z.object({ callback_data: z.string().optional() })),
        ),
      })
      .optional(),
  }),
});
type Voice = z.infer<typeof voice>;

// Requests of agents from the queue in BB Tasks, in the owner's dialog with
// the bot or in the group of their project. The task owns the decision: an
// answer becomes the owner's comment there, and BB Tasks passes it to the agent
// who asked.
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
    rooms?: Rooms;
    botId?: number;
  },
) {
  const db = store(bb);
  const { rooms } = options;
  const dialog: Place = { chat: ownerId };
  const at = (place: Place) => messages(api, place, lifetime);
  // For the request itself: the owner may disconnect the group meanwhile.
  const into = (place: Place) =>
    messages(
      api,
      place,
      lifetime,
      () => place.chat === ownerId || !!rooms?.connected(place.chat),
    );
  const { look, comments, queued, answer, read, trouble } = tracker(
    bb,
    lifetime,
  );
  const { leads, successor, tell: handOver } = handover(bb, lifetime);
  // Who has asked for what is open now.
  const askers = new Map<string, string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | undefined;
  let problem: Trouble | undefined;
  lifetime.addEventListener("abort", () => clearTimeout(timer), { once: true });

  const bold = (text: string): Block => ({
    type: "paragraph",
    text: { type: "bold", text },
  });
  const paragraph = (text: string): Block => ({ type: "paragraph", text });
  const summary = ({ name }: Row, lines: string[]): Article => ({
    blocks: [
      bold(name),
      ...lines.map((text) => paragraph(hideCredentials(text))),
    ],
    skip_entity_detection: true,
  });
  const names = (files: TaskFile[]) =>
    files.map((f) => clip(hideCredentials(f.fileName), 100)).join(", ");
  function link({ name }: Row) {
    const [key] = name.split(" ");
    const base = webLink(options.address() ?? "");
    const url = base && new URL("/plugins/tasks/tasks/task/" + key, base).href;
    return url ? [[{ text: options.texts().open, url }]] : [];
  }

  const buttonsOf = (row: Row) => {
    const t = options.texts();
    const button = (choice: "yes" | "no") => ({
      text: t[choice],
      callback_data: "gl:" + choice + ":" + row.id,
      style: choice === "yes" ? "success" : "danger",
    });
    return [[button("yes"), button("no")]];
  };
  function view(row: Row, { task, question, files }: Request, missed?: Room) {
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
    const home = missed ? [paragraph(t.cameHome(missed.title))] : [];
    const notes = [
      ...(about?.cut || ask.cut ? [bold(t.cut)] : []),
      ...(files.length
        ? [paragraph(t.filesFollow(names(files.slice(0, maxFiles))))]
        : []),
      ...home,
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
        ...home,
        paragraph(t.ownWords),
      ],
      skip_entity_detection: true,
    };
    const card = (rich_message: Article, rows: object[][]) => ({
      rich_message,
      reply_markup: { inline_keyboard: [...buttonsOf(row), ...rows] },
      ...(options.silent() && { disable_notification: true }),
    });
    // Telegram may dislike the address of this BB or something in the text.
    // Neither is a reason to leave the agent without an answer.
    return [card(rich, link(row)), card(rich, []), card(plain, [])];
  }
  async function deliver(
    row: Row,
    now: Request,
    place: Place,
    missed: Room | undefined,
  ) {
    return firstAccepted(
      (body) => into(place)("sendRichMessage", body),
      view(row, now, missed),
    );
  }
  // Cards in every place, and projects whose group has refused a card in this
  // round.
  let shown = new Map<string, number>();
  let shut = new Set<string>();
  const keyOf = ({ chat, topic }: Place) => chat + ":" + (topic ?? "");
  const count = (place: Place = dialog) =>
    void shown.set(keyOf(place), (shown.get(keyOf(place)) ?? 0) + 1);
  const full = (place: Place = dialog) =>
    (shown.get(keyOf(place)) ?? 0) >= maxShown;

  // The card goes to the group of the project. When Telegram refuses it there,
  // it goes to the owner's dialog at once, or waits for its turn there.
  async function send(
    id: string,
    now: Request,
    room: Room | undefined,
    target: Room | undefined,
  ) {
    for (;;) {
      const row = db.get(id)!;
      // The copy may arrive although Telegram does not confirm it.
      if (target) remember(row, target.chat);
      try {
        const place = target
          ? { chat: target.chat, ...(target.topic && { topic: target.topic }) }
          : undefined;
        const card = await deliver(
          row,
          now,
          place ?? dialog,
          target ? undefined : room,
        );
        if (target) await rooms?.mark(target.project, false);
        return { card, place };
      } catch (error) {
        if (!target || !refused(error)) throw error;
        bb.log.warn("A group did not take a card: " + failureCode(error));
        if (error.moved && error.moved !== target.chat) {
          await rooms?.moved(target.chat, error.moved);
          target = { ...target, chat: error.moved, topic: undefined };
        } else {
          await rooms?.mark(target.project, true);
          shut.add(target.project);
          if (full()) return;
          count();
          target = undefined;
        }
      }
    }
  }
  const remember = (row: Row, chat: number) => {
    if (!row.chats?.includes(chat))
      db.save({ ...row, chats: [...(row.chats ?? []), chat] });
  };

  const remove = (card: number, { chat }: Place) =>
    api("deleteMessage", { chat_id: chat, message_id: card }).catch(() => {});
  async function say(place: Place, text: string, reply?: number) {
    await at(place)("sendRichMessage", {
      ...(reply && {
        reply_parameters: {
          message_id: reply,
          allow_sending_without_reply: true,
        },
      }),
      rich_message: literalArticle(text),
    });
  }
  // What the owner has to know about a card. When its group does not take the
  // message, it comes to the dialog.
  const inform = (row: Row, ...lines: string[]) =>
    at(dialog)("sendRichMessage", { rich_message: summary(row, lines) });
  async function tell(row: Row, place: Place, text: string, reply?: number) {
    try {
      await say(place, text, reply);
    } catch (error) {
      if (place.chat === ownerId || !refused(error)) throw error;
      await inform(row, text);
    }
  }
  function finish(id: string) {
    const { answer: _, ...row } = db.get(id)!;
    db.save({ ...row, state: "closed", due: Date.now() });
  }
  // Whether the card shows it now, as far as anybody knows.
  async function note(id: string, ...lines: string[]) {
    const row = db.get(id)!;
    if (!row.card) return false;
    const edit = (rows: object[][]) =>
      at(row.place ?? dialog)("editMessageText", {
        message_id: row.card,
        rich_message: summary(row, lines),
        reply_markup: { inline_keyboard: rows },
      });
    return edit(link(row))
      .catch((error) => {
        if (failureCode(error) !== "400") throw error;
        return edit([]);
      })
      .then(
        () => true,
        (error) => !refused(error) || error.same,
      );
  }
  // What has become of the owner's answer.
  async function report(id: string, ...lines: string[]) {
    const row = db.get(id)!;
    if (!(await note(id, ...lines)) && (row.place || !row.card))
      await inform(row, ...lines);
  }
  async function close(id: string, ...lines: string[]) {
    finish(id);
    await note(id, ...lines);
  }
  const outdated = (now?: Request) =>
    now ? options.texts().changed : options.texts().answered;

  // The files are part of what the owner approves.
  async function attach(
    id: string,
    card: number,
    files: TaskFile[],
    target: Place,
  ) {
    const send = into(target);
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
        const message = await send(method, {
          ...media,
          ...(thumbnail && { thumbnail }),
          ...place,
        }).catch((error) => {
          // A video that Telegram refuses can still be downloaded.
          if (method !== "sendVideo" || failureCode(error) !== "400")
            throw error;
          return send("sendDocument", { file: media.file, ...place });
        });
        const row = db.get(id)!;
        db.save({ ...row, files: [...(row.files ?? []), message] });
      } catch {
        lifetime.throwIfAborted();
        lost.push(item);
      }
    }
    if (lost.length)
      await tell(
        db.get(id)!,
        target,
        options.texts().filesLost(names(lost)),
        card,
      ).catch((error) => {
        lifetime.throwIfAborted();
        bb.log.warn("A missing file was not reported: " + failureCode(error));
      });
  }

  async function show(
    id: string,
    room: Room | undefined,
    target: Room | undefined,
  ) {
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
    let sent: { card: number; place?: Place } | undefined;
    try {
      sent = await send(id, now, room, target);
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
    if (!sent) {
      if (last.state === "wait")
        db.save({ ...last, tries: row.tries, due: Date.now() });
      return;
    }
    const { card, place } = sent;
    if (last.state !== "wait")
      return void (await remove(card, place ?? dialog));
    db.save({
      ...{ ...last, card, place, state: "shown" },
      ...(place && { due: Date.now() + checkPause }),
    });
    await attach(id, card, now.files, place ?? dialog);
  }
  // Repeating the buttons of a card changes nothing and shows that it is there.
  // A card that has vanished from its group comes once more, to the dialog.
  async function check(id: string) {
    const row = db.get(id)!;
    const { place, card } = row;
    if (!place || row.due > Date.now()) return;
    db.save({ ...row, due: Date.now() + checkPause });
    for (const rows of [link(row), []])
      try {
        await api("editMessageReplyMarkup", {
          ...{ chat_id: place.chat, message_id: card },
          reply_markup: { inline_keyboard: [...buttonsOf(row), ...rows] },
        });
        return;
      } catch (error) {
        lifetime.throwIfAborted();
        if (!refused(error) || error.same) return;
        if (error.moved) await rooms?.moved(place.chat, error.moved);
        // The owner may have pressed a button meanwhile.
        const { card: _, place: __, files: ___, ...rest } = db.get(id)!;
        if (rest.state !== "shown") return;
        // The address of this BB is still no reason to give up the card.
        if (error.code === 400 && !error.moved && rows.length) continue;
        bb.log.warn("A card has vanished from a group: " + failureCode(error));
        db.save({
          ...{ ...rest, state: "wait", due: Date.now() },
          ...(!error.moved && { home: true }),
        });
        return;
      }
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
        if (now?.version !== row.request) {
          finish(id);
          return await report(id, t.notSent(clip(value, 500)), outdated(now));
        }
        const { threadId, createdAt } = now.question;
        const next =
          row.lead && threadId
            ? await successor(row.lead, threadId, createdAt)
            : undefined;
        comment = await answer(task, value, !next);
        if (next) {
          finish(id);
          const told = await handOver(next, now.task.key, value);
          return await report(
            id,
            "→ " + clip(value, 1000),
            told ? t.tookOver : t.notPassed,
          );
        }
      }
      finish(id);
      await report(
        id,
        "→ " + clip(value, 1000),
        (await received(task, comment.id)) ? t.passed : t.notPassed,
      );
    } catch {
      lifetime.throwIfAborted();
      if (db.get(id)!.state !== "sending") return;
      bb.log.warn("BB Tasks did not accept an answer.");
      const { answer: _, ...rest } = db.get(id)!;
      // The card may have left its group while the answer was on its way.
      db.save(
        rest.card
          ? { ...rest, state: "shown" }
          : { ...rest, state: "wait", due: Date.now() },
      );
      await tell(row, row.place ?? dialog, t.refused, row.card);
    } finally {
      busy.delete(id);
    }
  }

  // Whether the thread that asks leads its project. It may be pinned a little
  // later than it asks.
  async function notice(id: string, { question }: Request) {
    if (question.threadId) askers.set(id, question.threadId);
    if (db.get(id)!.lead || !question.threadId) return;
    const lead = await leads(question.threadId);
    const row = db.get(id)!;
    if (lead && row.state !== "closed") db.save({ ...row, lead });
  }

  async function work() {
    for (const { id } of db.in("sending")) await submit(id);
    shown = new Map();
    shut = new Set();
    for (const { id, task, request } of db.in("shown")) {
      const now = await look(task);
      // The owner may have pressed a button meanwhile.
      if (db.get(id)!.state !== "shown") continue;
      if (now?.version !== request) await close(id, outdated(now));
      else {
        await notice(id, now);
        await check(id);
        const row = db.get(id)!;
        if (row.state === "shown") count(row.place);
      }
    }
    const queue = options.queue();
    const asked = new Map<string, Request>();
    for (const { id } of queue ? await queued(queue) : []) {
      const now = await look(id);
      if (!now) continue;
      const { key, title } = now.task;
      const name = clip(hideCredentials(key + " · " + title), 300);
      db.add(now.version, { task: id, name });
      asked.set(now.version, now);
    }
    for (const { id } of db.in("wait")) {
      const row = db.get(id)!;
      if (row.state !== "wait") continue;
      const now = asked.get(row.request);
      if (!now) finish(id);
      else if (row.due <= Date.now()) {
        const room = await rooms?.of(now.threads);
        const target =
          row.home || (room && shut.has(room.project)) ? undefined : room;
        // A card that the owner has seen already does not queue again.
        if (!row.home && full(target)) continue;
        count(target);
        await notice(id, now);
        await show(id, room, target);
      }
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

  // Any copy of the card with the random ID is genuine, also one that Telegram
  // has not confirmed.
  const open = (row: Row | undefined): row is Row =>
    row?.state === "shown" || (row?.state === "wait" && !!row.tries);
  // The owner answers this copy of the card. Another one goes away, and the
  // numbers of its files mean nothing in this chat.
  function claim(row: Row, place: Place, card: number) {
    const old = row.place ?? dialog;
    const here = old.chat === place.chat;
    const { place: _, files, ...rest } = row;
    const other = row.card;
    return {
      row: {
        ...{ ...rest, card, files: here ? files : undefined },
        ...(place.chat !== ownerId && { place: here ? old : place }),
      },
      async clean() {
        if (other && (other !== card || !here)) await remove(other, old);
      },
    };
  }
  // A copy in a group that is not the current card: its buttons tell which
  // request it is, if the message comes from this very bot.
  function copyOf(
    chat: number,
    m: z.infer<typeof written>["reply_to_message"],
  ) {
    if (!options.botId || m.from?.id !== options.botId) return;
    for (const { callback_data } of m.reply_markup?.inline_keyboard.flat() ??
      []) {
      const [, id] = /^gl:yes:([a-f0-9]{24})$/.exec(callback_data ?? "") ?? [];
      const row = id ? db.get(id) : undefined;
      if (row?.chats?.includes(chat)) return row;
    }
  }

  return {
    tick,
    status: (): { trouble?: Trouble; open: number; unsent: number } => ({
      trouble: options.queue() ? problem : undefined,
      open: db.in("shown").length,
      unsent: db.in("wait").filter((row) => row.tries).length,
    }),
    // The threads that wait for the owner, once for every open card.
    waiting: () => db.in("shown").flatMap(({ id }) => askers.get(id) ?? []),
    // Projects whose threads have asked for something, the latest first.
    async projects() {
      const rows = (["shown", "sending", "wait", "closed"] as const)
        .flatMap(db.in)
        .sort((a, b) => b.due - a.due);
      const tasks = [...new Set(rows.map((row) => row.task))].slice(0, 100);
      const askers: (string | null | undefined)[] = [];
      for (let i = 0; i < tasks.length; i += 10)
        askers.push(
          ...(await Promise.all(
            tasks.slice(i, i + 10).map((task) =>
              comments(task).then(
                (all) => all.findLast((c) => c.kind === "agent")?.threadId,
                () => undefined,
              ),
            ),
          )),
        );
      const found = await Promise.all(
        [...new Set(askers)].map(async (threadId) =>
          threadId
            ? bb.sdk.threads.get({ threadId, signal: lifetime }).then(
                (thread) => thread.projectId,
                () => undefined,
              )
            : undefined,
        ),
      );
      return [...new Set(found)].filter((id) => id !== undefined);
    },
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
      const { chat, message_id: card } = c.message;
      const inGroup = chat.type !== "private";
      // Cards go only to the groups of the owner's choice.
      if (inGroup && !row?.chats?.includes(chat.id)) return;
      const owner = c.from.id === ownerId;
      let run: (() => Promise<void>) | undefined;
      // Everybody in a group can press a button, and Telegram itself says who
      // it was.
      if (owner && (inGroup || chat.id === ownerId) && open(row)) {
        const copy = claim(row, placeOf(c.message), card);
        const submitted = accept(copy.row, options.texts()[choice]);
        run = () => copy.clean().then(submitted);
      }
      const t = options.texts();
      const refusal = inGroup && !owner ? t.notOwner : t.closed;
      return async () => {
        await api("answerCallbackQuery", {
          callback_query_id: c.id,
          ...(!run && { text: refusal }),
        }).catch(() => {});
        await run?.();
      };
    },
    // The owner's own words, written or spoken in reply to a card or its file.
    reply(raw: unknown) {
      const m = written.safeParse(raw).data;
      if (!m) return;
      const inGroup = m.chat.type !== "private";
      const owner =
        m.from.id === ownerId && !m.from.is_bot && m.sender_chat === undefined;
      if (!inGroup && (!owner || m.chat.id !== ownerId)) return;
      const text = m.text?.trim();
      if ((!text && !m.voice) || text?.startsWith("/")) return;
      const replied = m.reply_to_message.message_id;
      // Every group numbers its messages from one.
      const known = (["shown", "sending", "closed"] as const)
        .flatMap(db.in)
        .filter((r) => r.place?.chat === (inGroup ? m.chat.id : undefined))
        .find((r) => r.card === replied || r.files?.includes(replied));
      const row =
        known ?? (inGroup ? copyOf(m.chat.id, m.reply_to_message) : undefined);
      if (!row) return;
      const t = options.texts();
      const here = placeOf(m);
      // Nobody can tell which administrator has written an anonymous answer.
      // What other people write under an open card stays between them.
      if (!owner) {
        if (row.state === "closed") return;
        return m.sender_chat !== undefined && open(row)
          ? () => say(here, t.anonymous, m.message_id)
          : async () => {};
      }
      const refuse = (why: string) => () => tell(row, here, why, m.message_id);
      const take = (value: string) => {
        const now = db.get(row.id);
        if (!open(now)) return refuse(t.late);
        if (value.length > answerText) return refuse(t.tooLong);
        if (known) return accept(now, value);
        const copy = claim(now, here, replied);
        const submitted = accept(copy.row, value);
        return () => copy.clean().then(submitted);
      };
      if (text || !open(row)) return take(text ?? "");
      return async () => {
        const heard = await options.transcribe(m.voice!).catch(() => undefined);
        await (heard ? take(heard) : refuse(t.unheard))();
      };
    },
  };
}
