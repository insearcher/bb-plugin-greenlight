import { randomBytes } from "node:crypto";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  beginning,
  clip,
  gist,
  hideCredentials,
  literalArticle,
  webLink,
  type Article,
  type Block,
  type RichText,
} from "./article.ts";
import type { Binding } from "./connection.ts";
import { icons, outsideIcon, overviewIcon } from "./icons.ts";
import {
  commandOf,
  line,
  menuLife,
  placeOf,
  type Command,
  type Room,
} from "./rooms.ts";
import { news, type News } from "./store.ts";
import {
  BotError,
  directMessages,
  failureCode,
  firstAccepted,
  floodWait,
  messages,
  refused,
  type Api,
} from "./telegram.ts";
import type { FeedStatus, Texts } from "./texts.ts";
import { tracker } from "./tracker.ts";

const second = 1000;
const minute = 60 * second;
const day = 24 * 60 * minute;
const poll = 15 * second;
// The owner may be reading the answer in BB right now.
const readPause = 30 * second;
// BB repeats many failed turns by itself.
const failurePause = 2 * minute;
// A card changes at most this often, and is compared with BB at least this
// often, because not every change is announced.
const cardPause = minute;
const sweepPause = 5 * minute;
const checkPause = 15 * minute;
// Telegram takes twenty messages a minute in a group. The rest is for requests.
const perMinute = 15;
// Minutes before something that Telegram has not confirmed is sent again. It may
// be there already, so this has an end.
const pauses = [1, 5, 15, 60];
// Older news come without a sound.
const freshFor = 60 * minute;
const longestPause = 10 * minute;
// A project is alive when one of its main threads has worked within this time.
const liveFor = 7 * day;
// After a long stop only what is still news.
const missedFor = 12 * 60 * minute;
const textLimit = 3500;
const page = 200;

const positive = z.int().positive();
// A topic with the pinned card that the bot keeps up to date.
const spotSchema = z.object({
  topic: positive.optional(),
  card: positive.optional(),
  // The owner has deleted the topic and does not want it back.
  removed: z.boolean().optional(),
  // How many times Telegram has not confirmed the topic or its card, and when
  // the next attempt is.
  tries: z.int().optional(),
  next: z.int().optional(),
  // The emoji that the bot has given to the topic. The owner may have changed
  // it in Telegram since then.
  icon: z.string().optional(),
});
const topicSchema = spotSchema.extend({
  project: z.string(),
  name: z.string(),
  // The latest result of the project, in one line.
  last: z
    .object({ at: z.int(), title: z.string(), text: z.string() })
    .optional(),
});
const savedSchema = z.object({
  botId: positive,
  ownerId: positive,
  chat: z.int().negative(),
  title: z.string(),
  // Until then everything that has happened in BB is known.
  alive: z.int(),
  // Telegram does not let the bot into the group.
  lost: z.boolean().optional(),
  // The owner has disconnected the group. Its topics are still there.
  off: z.boolean().optional(),
  overview: spotSchema,
  topics: z.array(topicSchema),
});
type Spot = z.infer<typeof spotSchema>;
type Topic = z.infer<typeof topicSchema>;
type Saved = z.infer<typeof savedSchema>;
const key = "feed";
// The topic for requests that belong to no project.
const outside = "";

const member = z.object({
  status: z.string(),
  can_manage_topics: z.boolean().optional(),
  can_pin_messages: z.boolean().optional(),
});
const made = z.object({ message_thread_id: positive });
const choice = z.object({
  id: z.string().min(1),
  data: z.string().regex(/^gl:feed:[a-f0-9]{16}:(?:yes|no)$/),
  from: z.object({ id: positive }),
  message: z.object({
    message_id: positive,
    chat: z.object({ id: positive, type: z.literal("private") }),
  }),
});

// What BB says about a thread in its events.
type Thread = {
  id: string;
  projectId: string;
  parentThreadId: string | null;
  visibility: string;
  originPluginId: string | null;
  title: string | null;
  titleFallback: string | null;
};
type Look = {
  working: number;
  waiting: number;
  broken: number;
  board?: { doing: number; todo: number };
  // The main thread that has worked last, and when.
  latest?: { id: string; title: string; at: number };
};

// All projects in one group: a topic for each of them with its state and the
// results of its main threads, and one topic with the state of all. The owner
// decides in Telegram which topics make a sound.
export type Feed = Awaited<ReturnType<typeof feed>>;
export async function feed(
  bb: BbPluginApi,
  api: Api,
  { botId, ownerId }: Binding,
  username: string,
  signal: AbortSignal,
  options: {
    texts: () => Texts;
    language: () => string;
    zone: () => string;
    silent: () => boolean;
    address: () => string | undefined;
    // The threads that wait for an answer to a request in the queue.
    waiting: () => string[];
    // Whether the owner wants the requests in these topics too.
    requests: () => boolean;
    // The same bot, but a call that has begun ends also when the connection is
    // closed. Otherwise nobody would know what has arrived.
    lasting: Api;
  },
) {
  const { kv } = bb.storage;
  const known = savedSchema.safeParse(await kv.get(key)).data;
  let before =
    known?.botId === botId && known.ownerId === ownerId ? known : undefined;
  let state = before?.off ? undefined : before;
  const queue = news(bb);
  const dm = directMessages(api, ownerId, signal);
  const { board } = tracker(bb, signal);
  const pictures = icons(api);
  const save = (s: Saved) => (state === s ? kv.set(key, s) : Promise.resolve());

  const menus = new Map<
    string,
    { chat: number; title: string; until: number }
  >();
  const dirty = new Set<string>();
  const looked = new Map<string, number>();
  const looks = new Map<string, Look>();
  // What the cards show now, as far as this run knows.
  const shown = new Map<Spot, string>();
  // After the owner's command a missing topic is made again once.
  const revived = new Set<Spot>();
  const owners = new Map<string, string>();
  let names = new Map<string, string>();
  let asking = "";
  let listed = "";
  let swept = 0;
  let checked = 0;
  let caughtUp = false;
  let failures = 0;
  let until = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | undefined;
  signal.addEventListener("abort", () => clearTimeout(timer), { once: true });

  let calls: number[] = [];
  let reached = false;
  // Calls to the group, as long as it is the right one.
  const paced =
    (s: Saved): Api =>
    async (method, body) => {
      signal.throwIfAborted();
      if (state !== s) throw Error("Another group");
      const now = Date.now();
      calls = calls.filter((at) => at > now - minute);
      if (calls.length >= perMinute)
        throw new BotError(429, Math.ceil((calls[0] + minute - now) / second));
      calls.push(now);
      const result = await options.lasting(method, body);
      reached = true;
      return result;
    };
  const into = (s: Saved, { topic }: Spot) =>
    messages(paced(s), { chat: s.chat, topic }, signal, () => state === s);
  const over = (s: Saved) => signal.aborted || state !== s;
  const unconfirmed = (error: unknown) =>
    error instanceof BotError &&
    (!error.code || error.code >= 500) &&
    error.reason !== "unsent";

  const { texts } = options;
  const t = () => texts().feed;
  const time = (at: number) =>
    new Intl.DateTimeFormat(options.language(), {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone: options.zone(),
    }).format(at);
  const bold = (text: string): RichText => ({ type: "bold", text });
  const paragraph = (text: RichText): Block => ({ type: "paragraph", text });
  const article = (blocks: Block[]): Article => ({
    blocks,
    skip_entity_detection: true,
  });
  const titleOf = (thread: {
    title: string | null;
    titleFallback: string | null;
  }) => line(hideCredentials(thread.title || thread.titleFallback || "…"), 100);

  // Projects of BB by ID. Threads outside of a project belong to none.
  async function readNames() {
    const found = await bb.sdk.projects.list({ signal });
    names = new Map(found.map(({ id, name }) => [id, line(name, 100) || id]));
  }
  async function threadsOf(filter: {
    projectId?: string;
    hasParent?: boolean;
  }) {
    const all = [];
    for (let offset = 0; ; offset += page) {
      const threads = await bb.sdk.threads.list({
        ...{ ...filter, archived: false, limit: page, offset, signal },
      });
      all.push(...threads);
      if (threads.length < page) return all;
    }
  }
  const main = (thread: Thread) =>
    !thread.parentThreadId &&
    thread.visibility === "visible" &&
    thread.originPluginId !== "side-chat";
  async function ownerOf(threadId: string) {
    const found =
      owners.get(threadId) ??
      (await bb.sdk.threads.get({ threadId, signal }).then(
        (thread) => thread.projectId,
        () => undefined,
      ));
    if (found) owners.set(threadId, found);
    return found;
  }

  async function inspect(project: string): Promise<Look> {
    const now = Date.now();
    const all = await threadsOf({ projectId: project });
    const askers = await Promise.all(options.waiting().map(ownerOf));
    const mains = all
      .filter(main)
      .sort((a, b) => b.statusChangedAt - a.statusChangedAt);
    const [latest] = mains;
    return {
      working: all.filter((x) => /^(?:active|starting)$/.test(x.status)).length,
      waiting:
        all.filter((x) => x.hasPendingInteraction).length +
        askers.filter((id) => id === project).length,
      broken: mains.filter(
        (x) => x.status === "error" && x.statusChangedAt > now - day,
      ).length,
      board: await board(project).catch(() => undefined),
      ...(latest && {
        latest: {
          ...{ id: latest.id, title: titleOf(latest) },
          at: latest.statusChangedAt,
        },
      }),
    };
  }
  const capital = (text: string) => text[0].toUpperCase() + text.slice(1);
  const words = ({ working, waiting, broken }: Look) => [
    ...(waiting ? [t().waiting(waiting)] : []),
    ...(broken ? [t().broken(broken)] : []),
    ...(working ? [t().working(working)] : []),
  ];

  // Something new in the group. Without a confirmation nobody knows whether it
  // is there, so the next attempts come later and later, and not for ever.
  async function make<T>(
    s: Saved,
    spot: Spot,
    name: string,
    run: () => Promise<T>,
  ): Promise<T | undefined> {
    if ((spot.next ?? 0) > Date.now()) return;
    try {
      const result = await run();
      delete spot.tries;
      delete spot.next;
      return result;
    } catch (error) {
      if (!unconfirmed(error)) throw error;
      const tries = spot.tries ?? 0;
      spot.tries = tries + 1;
      if (pauses[tries]) spot.next = Date.now() + pauses[tries] * minute;
      else {
        forget(spot);
        spot.removed = true;
        void dm("sendRichMessage", {
          rich_message: literalArticle(t().unconfirmed(name, username)),
        }).catch(() => {});
      }
      await save(s);
      throw error;
    }
  }
  function forget(spot: Spot) {
    for (const key of ["topic", "card", "tries", "next", "removed"] as const)
      delete spot[key];
    shown.delete(spot);
  }

  // A topic is easier to find in the list with a picture of its own.
  async function iconOf(s: Saved, spot: Spot) {
    if (spot.icon) return spot.icon;
    if (spot === s.overview) return overviewIcon;
    if ("project" in spot && spot.project === outside) return outsideIcon;
    const used = [s.overview, ...s.topics].flatMap((x) => x.icon ?? []);
    return pictures.next([...used, overviewIcon, outsideIcon]);
  }
  async function open(s: Saved, spot: Spot, name: string) {
    if (spot.topic || spot.removed) return;
    const picture = await iconOf(s, spot)
      .then((icon) => (icon ? pictures.find(icon) : undefined))
      .catch(() => undefined);
    const plain = { chat_id: s.chat, name: clip(name, 128) };
    spot.topic = await make(s, spot, name, async () => {
      const answer = await firstAccepted(
        (body) =>
          floodWait(...([signal, 60, () => state === s] as const), () =>
            paced(s)("createForumTopic", body),
          ),
        [
          ...(picture ? [{ ...plain, icon_custom_emoji_id: picture.id }] : []),
          plain,
        ],
      );
      if (picture) spot.icon = picture.emoji;
      return made.parse(answer).message_thread_id;
    });
    if (spot.topic) await save(s);
  }
  // The card of a topic stays in its place, and a new text makes no sound.
  async function show(s: Saved, spot: Spot, body: Article, name: string) {
    const text = JSON.stringify(body);
    if (spot.removed || (spot.card && shown.get(spot) === text)) return;
    await open(s, spot, name);
    if (!spot.topic) return;
    if (spot.card)
      try {
        await into(s, spot)("editMessageText", {
          message_id: spot.card,
          rich_message: body,
        });
      } catch (error) {
        if (!refused(error) || error.reason === "denied") throw error;
        // Without the card in Telegram there will be a new one. With any other
        // refusal the old text stays until there is something new to show.
        if (error.reason === "missing" || error.reason === "gone")
          delete spot.card;
        else if (!error.same)
          bb.log.warn("A card was not changed: " + failureCode(error));
      }
    if (!spot.card) {
      try {
        spot.card = await make(s, spot, name, () =>
          into(s, spot)("sendRichMessage", {
            rich_message: body,
            disable_notification: true,
          }),
        );
      } catch (error) {
        if (!(await removed(s, spot, error))) throw error;
        return;
      }
      if (!spot.card) return;
      await save(s);
      await floodWait(...([signal, 60, () => state === s] as const), () =>
        paced(s)("pinChatMessage", {
          ...{ chat_id: s.chat, message_id: spot.card },
          disable_notification: true,
        }),
      ).catch((error) => {
        if (over(s)) throw error;
        bb.log.warn("A card was not pinned: " + failureCode(error));
      });
    }
    revived.delete(spot);
    shown.set(spot, text);
  }
  async function removed(s: Saved, spot: Spot, error: unknown) {
    if (!(error instanceof BotError) || error.reason !== "gone") return false;
    forget(spot);
    if (!revived.delete(spot)) spot.removed = true;
    else if ("project" in spot) {
      dirty.add(String(spot.project));
      looked.delete(String(spot.project));
    }
    await save(s);
    return true;
  }

  async function refresh(s: Saved, topic: Topic) {
    const { project } = topic;
    dirty.delete(project);
    looked.set(project, Date.now());
    topic.name = names.get(project) ?? topic.name;
    const look = await inspect(project);
    looks.set(project, look);
    if (!topic.last && look.latest) {
      const { id, title, at } = look.latest;
      const output = await outputOf(id).catch(() => undefined);
      if (output?.trim()) topic.last = { at, title, text: summary(output) };
    }
    const { last } = topic;
    const doing = words(look);
    const { doing: now, todo } = look.board ?? { doing: 0, todo: 0 };
    await show(
      s,
      topic,
      article([
        paragraph(bold(topic.name)),
        paragraph(doing.length ? capital(doing.join(" · ")) : t().idle),
        ...(last
          ? [paragraph([bold(t().last(time(last.at))), " ", last.text])]
          : []),
        ...(now || todo ? [paragraph(t().board(now, todo))] : []),
      ]),
      topic.name,
    );
  }
  const summary = (text: string) =>
    gist(hideCredentials(clip(text, 12_000)), 200, t().thread) || t().cut;
  const outputOf = async (threadId: string) =>
    (await bb.sdk.threads.output({ threadId, signal })).output;

  async function overview(s: Saved) {
    const topics = s.topics.filter((x) => !x.removed && names.has(x.project));
    if (topics.some((x) => !looked.has(x.project))) return;
    const rows = topics
      .filter((x) => looks.has(x.project))
      .map((topic) => {
        const look = looks.get(topic.project)!;
        const rank = look.waiting ? 0 : look.broken ? 1 : look.working ? 2 : 3;
        return { topic, look, rank, at: look.latest?.at ?? 0 };
      })
      .sort((a, b) => a.rank - b.rank || b.at - a.at);
    const due = Date.now() - checked >= checkPause;
    const list = rows.map(({ topic, look, rank, at }) =>
      paragraph([
        ["🟡", "🔴", "🟢", "⚪️"][rank] + " ",
        topic.topic
          ? {
              type: "url",
              url: new URL(
                [String(s.chat).replace(/^-100/, ""), topic.topic].join("/"),
                "https://t.me/c/",
              ).href,
              text: bold(topic.name),
            }
          : bold(topic.name),
        " · " +
          (rank < 3
            ? words(look).join(" · ")
            : at
              ? t().quiet(time(at))
              : t().idle),
      ]),
    );
    const same = JSON.stringify(list);
    if (!due && same === listed && s.overview.card) return;
    await show(
      s,
      s.overview,
      article([
        ...(list.length ? list : [paragraph(t().empty)]),
        paragraph(t().checked(time(Date.now()))),
      ]),
      t().overview,
    );
    listed = same;
    checked = Date.now();
  }

  function bodies(n: News): Record<string, unknown>[] {
    const text = hideCredentials(clip(n.text, 20_000));
    const { blocks, cut } = text.trim()
      ? beginning(text, textLimit, t().thread)
      : { blocks: [], cut: false };
    const head = paragraph(bold(n.title));
    const said = [...(n.failed ? [paragraph(t().failed)] : []), ...blocks];
    const base = webLink(options.address() ?? "");
    const url = base && new URL("/threads/" + n.thread, base).href;
    const more = cut ? [paragraph(bold(t().cut))] : [];
    const rich = { rich_message: article([head, ...said, ...more]) };
    return [
      ...(url
        ? [
            {
              ...rich,
              reply_markup: {
                inline_keyboard: [[{ text: texts().open, url }]],
              },
            },
          ]
        : []),
      rich,
      {
        rich_message: literalArticle(
          [
            n.title,
            ...(n.failed ? [t().failed] : []),
            gist(text, textLimit, t().thread),
          ].join("\n\n"),
        ),
      },
    ];
  }
  async function post(s: Saved, n: News) {
    if (!names.has(n.project)) return queue.done(n.id);
    const thread = await bb.sdk.threads
      .get({ threadId: n.thread, signal })
      .catch(() => undefined);
    signal.throwIfAborted();
    if (n.failed) {
      if (thread?.status !== "error" || queue.knownFailure(n))
        return queue.done(n.id);
      // BB is going to repeat the turn.
      if (thread.queuedMessageCount)
        return queue.again(n.id, Date.now() + failurePause, false);
    }
    let topic = s.topics.find((x) => x.project === n.project);
    if (!topic) {
      topic = { project: n.project, name: names.get(n.project)! };
      s.topics.push(topic);
    }
    const read =
      !!thread && (thread.lastReadAt ?? 0) >= thread.latestAttentionAt;
    const quiet =
      (read && !n.failed) || n.at < Date.now() - freshFor || options.silent();
    try {
      if (!topic.card && !topic.removed) await refresh(s, topic);
      // Without its topic the message would land in the general one.
      if (!topic.topic) {
        if (topic.removed) return queue.done(n.id);
        return queue.again(n.id, topic.next ?? Date.now(), false);
      }
      await firstAccepted(
        (body) =>
          into(s, topic)("sendRichMessage", {
            ...body,
            ...(quiet && { disable_notification: true }),
          }),
        bodies(n),
      );
    } catch (error) {
      if (await removed(s, topic, error)) {
        if (topic.removed) queue.done(n.id);
        return;
      }
      const bot = error instanceof BotError ? error : undefined;
      if (!bot && over(s)) throw error;
      // Nothing has arrived, and it will go as soon as Telegram answers.
      if (bot && (bot.code === 429 || /denied|unsent/.test(bot.reason ?? "")))
        throw error;
      const pause = refused(error) ? undefined : pauses[n.tries];
      if (pause) queue.again(n.id, Date.now() + pause * minute);
      else {
        queue.done(n.id);
        bb.log.warn("A message was given up: " + failureCode(error));
      }
      // What is wrong with one project is no reason to stop the others.
      if (bot && !refused(error)) throw error;
      return;
    }
    queue.done(n.id, true);
    const text = n.failed ? t().failed : summary(n.text);
    topic.last = { at: n.at, title: n.title, text };
    dirty.add(n.project);
    looked.delete(n.project);
    await save(s);
  }

  // BB does not repeat what it has announced while the plugin was not running.
  async function catchUp(s: Saved) {
    const since = Math.max(s.alive, Date.now() - missedFor);
    for (const thread of await threadsOf({ hasParent: false })) {
      const at = thread.statusChangedAt;
      const failed = thread.status === "error";
      if (
        at <= since ||
        !names.has(thread.projectId) ||
        !(failed || thread.status === "idle") ||
        !main(thread) ||
        queue.last(thread.id) >= at - second
      )
        continue;
      const text = failed
        ? ""
        : await outputOf(thread.id).catch(() => undefined);
      if (failed || text?.trim()) note(thread, text ?? "", failed, at);
    }
  }
  function note(thread: Thread, text: string, failed: boolean, at: number) {
    queue.add({
      ...{ thread: thread.id, project: thread.projectId, text, failed, at },
      title: titleOf(thread),
      due: at + (failed ? failurePause : readPause),
    });
  }

  // What is wrong with one topic is no reason to stop the others. Without
  // Telegram, or without access to the group, nothing else will work either.
  const apart = (s: Saved, run: Promise<void>) =>
    run.catch((error) => {
      const bot = error instanceof BotError ? error : undefined;
      if (over(s) || (bot && (!refused(bot) || bot.reason === "denied")))
        throw error;
      bb.log.warn("A topic was not updated: " + failureCode(error));
    });
  async function work(s: Saved) {
    const now = Date.now();
    queue.purge();
    reached = false;
    if (now - swept >= sweepPause) {
      await readNames();
      for (const { project } of s.topics) dirty.add(project);
      swept = now;
    }
    if (!caughtUp) {
      await catchUp(s);
      caughtUp = true;
    }
    const waiting = options.waiting().sort().join();
    if (waiting !== asking) {
      for (const { project } of s.topics) dirty.add(project);
      asking = waiting;
    }
    // The overview comes first, so that it is there from the start.
    if (!s.overview.topic) {
      listed = "";
      const body = article([paragraph(t().starting)]);
      await apart(s, show(s, s.overview, body, t().overview));
    }
    const extra = s.topics.find((x) => x.project === outside);
    if (extra) await apart(s, open(s, extra, extra.name));
    for (const n of queue.due()) {
      if (state !== s) return;
      await post(s, n);
    }
    for (const topic of s.topics) {
      if (state !== s) return;
      const { project, removed } = topic;
      const pause = Date.now() - (looked.get(project) ?? 0);
      if (!removed && names.has(project) && dirty.has(project))
        if (pause >= cardPause) await apart(s, refresh(s, topic));
    }
    if (state !== s) return;
    // Only an answer from the group shows that the bot is back.
    if (s.lost) checked = 0;
    await apart(s, overview(s));
    s.alive = now;
    if (reached) delete s.lost;
    await save(s);
  }
  async function trouble(s: Saved, error: unknown) {
    if (signal.aborted || state !== s) return;
    const denied = error instanceof BotError && error.reason === "denied";
    const delay = error instanceof BotError ? error.delay * second : 0;
    until =
      Date.now() +
      (denied
        ? longestPause
        : Math.max(delay, Math.min(longestPause, poll * 2 ** failures++)));
    bb.log.warn(
      "The project feed has stopped for a while: " +
        (error instanceof BotError ? failureCode(error) : "BB did not answer"),
    );
    if (!denied || s.lost) return;
    s.lost = true;
    await save(s);
    await dm("sendRichMessage", {
      rich_message: literalArticle(t().lostNow(s.title, username)),
    }).catch(() => {});
  }
  function tick(): Promise<void> {
    clearTimeout(timer);
    const s = state;
    if (!s || signal.aborted) return Promise.resolve();
    running ??= (
      Date.now() < until
        ? Promise.resolve()
        : work(s).then(() => {
            failures = 0;
          })
    )
      .catch((error) => trouble(s, error))
      .finally(() => {
        running = undefined;
        if (signal.aborted) return;
        timer = setTimeout(() => void tick(), poll);
        timer.unref();
      });
    return running;
  }
  async function afresh() {
    until = failures = swept = checked = 0;
    await running;
    await tick();
  }

  const answer = (text: string, more: object = {}) =>
    dm("sendRichMessage", { rich_message: literalArticle(text), ...more });
  async function offer({ chat }: Command) {
    if (chat.type === "private")
      return void (await answer(t().howTo(username)));
    const title = line(chat.title, 150);
    if (!chat.is_forum)
      return void (await answer(t().noTopics(title, username)));
    const about = { chat_id: chat.id };
    const me = member.parse(
      await api("getChatMember", { ...about, user_id: botId }),
    );
    if (!me.can_manage_topics || !me.can_pin_messages)
      return void (await answer(t().rights(title, username)));
    const people = z.int().parse(await api("getChatMemberCount", about));
    const nonce = randomBytes(8).toString("hex");
    for (const [old, menu] of menus)
      if (menu.until < Date.now()) menus.delete(old);
    menus.set(nonce, { chat: chat.id, title, until: Date.now() + menuLife });
    const button = (text: string, value: string) => ({
      text,
      callback_data: "gl:feed:" + nonce + ":" + value,
    });
    await dm("sendRichMessage", {
      rich_message: article([
        paragraph(t().choose(title)),
        paragraph(bold(t().people(people))),
        paragraph(t().warning),
        ...(chat.username ? [paragraph(texts().rooms.open)] : []),
      ]),
      reply_markup: {
        inline_keyboard: [
          [button(t().connect, "yes"), button(texts().rooms.cancel, "no")],
        ],
      },
    });
  }
  async function connect(chat: number, title: string) {
    await readNames();
    const now = Date.now();
    const live = new Map<string, number>();
    for (const thread of await threadsOf({ hasParent: false })) {
      const { projectId, statusChangedAt: at } = thread;
      if (names.has(projectId) && main(thread) && at > now - liveFor)
        live.set(projectId, Math.max(at, live.get(projectId) ?? 0));
    }
    // The command in the same group brings deleted topics back. The round that
    // runs now goes on with the same state.
    if (state?.chat !== chat) {
      queue.clear();
      state = {
        ...{ botId, ownerId, chat, title, alive: now },
        ...(before?.chat === chat
          ? { overview: before.overview, topics: before.topics }
          : { overview: {}, topics: [] }),
      };
      before = undefined;
      caughtUp = true;
    }
    const { topics, overview } = state;
    for (const spot of [overview, ...topics]) {
      for (const key of ["removed", "tries", "next"] as const) delete spot[key];
      if (spot.topic) revived.add(spot);
    }
    for (const [project] of [...live].sort((a, b) => b[1] - a[1]))
      if (!topics.some((x) => x.project === project))
        topics.push({ project, name: names.get(project)! });
    state.title = title;
    shown.clear();
    looked.clear();
    await save(state);
  }

  // Whether requests come to this group.
  const asks = (chat?: number) =>
    !!state && options.requests() && (!chat || state.chat === chat);
  return {
    tick,
    asks,
    // The topic for a request. When it is not there yet, it is made now, and
    // without it the request comes to the owner's dialog.
    async room(project: string | undefined): Promise<Room | undefined> {
      const s = state;
      if (!s || !asks()) return;
      if (project && !names.has(project)) await readNames().catch(() => {});
      const id = project && names.has(project) ? project : outside;
      let topic = s.topics.find((x) => x.project === id);
      if (!topic) {
        topic = { project: id, name: names.get(id) ?? t().outside };
        s.topics.push(topic);
      }
      if (!topic.topic && !topic.removed) {
        dirty.add(id);
        looked.delete(id);
        await running;
        await tick();
      }
      if (!topic.topic || state !== s) return;
      return {
        ...{ project: id, name: topic.name, chat: s.chat, topic: topic.topic },
        title: line(s.title + " · " + topic.name, 200),
      };
    },
    // Telegram has taken a request there, or has refused it: the topic may have
    // been deleted.
    async mark(project: string, error?: unknown) {
      const topic = state?.topics.find((x) => x.project === project);
      if (!state || !topic) return;
      if (error) await removed(state, topic, error);
      else revived.delete(topic);
    },
    // The round that has begun, to let it end before the next connection.
    idle: () => running,
    status: (): FeedStatus | undefined =>
      state && {
        title: state.title,
        topics: state.topics.filter((x) => x.topic).length,
        lost: !!state.lost,
        requests: asks(),
      },
    // Another emoji for the topic with this name.
    async draw(name: string, emoji: string) {
      const s = state;
      if (!s) return { trouble: "group" as const };
      const wanted = name.trim().toLowerCase();
      const spot = [{ spot: s.overview as Spot, title: t().overview }]
        .concat(s.topics.map((spot) => ({ spot, title: spot.name })))
        .find((x) => x.spot.topic && x.title.toLowerCase() === wanted)?.spot;
      if (!spot) return { trouble: "topic" as const };
      const picture = await pictures.find(emoji);
      if (!picture) {
        const all = [...(await pictures.list()).values()];
        return { trouble: "emoji" as const, all: all.map((x) => x.emoji) };
      }
      await paced(s)("editForumTopic", {
        ...{ chat_id: s.chat, message_thread_id: spot.topic },
        icon_custom_emoji_id: picture.id,
      }).catch((error) => {
        if (!(error instanceof BotError) || !error.same) throw error;
      });
      spot.icon = picture.emoji;
      await save(s);
      return {};
    },
    // The topics stay in the group. The bot finds them again when the owner
    // connects it once more.
    async stop() {
      if (!state) return;
      const topics = state.topics.map(({ last: _, ...topic }) => topic);
      before = { ...state, topics, off: true };
      state = undefined;
      queue.clear();
      await kv.set(key, before);
    },
    // Something has changed in the project of this thread.
    changed(thread: Thread) {
      if (state) dirty.add(thread.projectId);
    },
    // A main thread has ended its turn. What its helpers say is for the thread
    // that has started them.
    async ended(thread: Thread, text: string | null, failed = false) {
      this.changed(thread);
      if (!state || !main(thread) || (!failed && !text?.trim())) return;
      const at = Date.now();
      if (!names.has(thread.projectId)) await readNames();
      if (state && names.has(thread.projectId))
        note(thread, text ?? "", failed, at);
    },
    command(raw: unknown) {
      const found = commandOf(raw, "projects", username, ownerId);
      if (!found) return;
      const { from, m } = found;
      return async () => {
        if (from === "nobody")
          await messages(
            api,
            placeOf(m),
            signal,
          )("sendRichMessage", {
            rich_message: literalArticle(texts().rooms.anonymous),
          });
        if (from !== "owner") return;
        await offer(m).catch(async (error) => {
          signal.throwIfAborted();
          await answer(t().failedNow);
          throw error;
        });
      };
    },
    click(raw: unknown) {
      const c = choice.safeParse(raw).data;
      if (!c || c.from.id !== ownerId || c.message.chat.id !== ownerId) return;
      const [, , nonce, chosen] = c.data.split(":");
      const menu = menus.get(nonce);
      menus.delete(nonce);
      const fresh = menu && menu.until > Date.now() ? menu : undefined;
      return async () => {
        await api("answerCallbackQuery", {
          callback_query_id: c.id,
          ...(!fresh && { text: texts().rooms.expired }),
        }).catch(() => {});
        if (!fresh) return;
        const say = (text: string) =>
          dm("editMessageText", {
            message_id: c.message.message_id,
            rich_message: literalArticle(text),
            reply_markup: { inline_keyboard: [] },
          });
        if (chosen === "no") return void (await say(texts().rooms.canceled));
        try {
          await connect(fresh.chat, fresh.title);
        } catch (error) {
          signal.throwIfAborted();
          await say(t().failedNow);
          throw error;
        }
        await say(t().connected(fresh.title, username));
        await afresh();
      };
    },
  };
}
