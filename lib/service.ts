import { setTimeout as sleep } from "node:timers/promises";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { approvals, type Approvals } from "./approvals.ts";
import { literalArticle } from "./article.ts";
import { complaint, type Form } from "./card.ts";
import {
  memory,
  pairing,
  whoami,
  type Binding,
  type Bot,
  type Place,
} from "./connection.ts";
import { feed, type Feed } from "./feed.ts";
import { isQuiet } from "./quiet.ts";
import { rooms, type Rooms } from "./rooms.ts";
import { forms, store } from "./store.ts";
import {
  botApi,
  BotError,
  botOf,
  directMessages,
  failureCode,
  recording,
  type Api,
} from "./telegram.ts";
import { texts, type Language, type State, type Status } from "./texts.ts";
import { isProject, tracker } from "./tracker.ts";

export type Options = {
  enabled: boolean;
  // Another plugin receives the messages of this bot and passes them on.
  shared: boolean;
  queue: string;
  language: Language;
  quietHours: string;
  timeZone: string;
  // Requests come to the topics of the group with all projects.
  topics: boolean;
  // The address of this BB as the owner opens it on the phone.
  address: string | undefined;
};
const updateSchema = z.looseObject({
  update_id: z.int().nonnegative(),
  message: z.unknown().optional(),
  callback_query: z.unknown().optional(),
});
type Update = z.infer<typeof updateSchema>;
const updates = z.array(updateSchema);
// The owner's message that is not an answer to a card.
const stray = z.object({
  message_id: z.int().positive(),
  from: z.object({ id: z.int(), is_bot: z.literal(false) }),
  chat: z.object({ id: z.int(), type: z.literal("private") }),
  text: z.string().optional(),
});

const settled = (signal: AbortSignal) =>
  new Promise<void>((done) => {
    if (signal.aborted) done();
    signal.addEventListener("abort", () => done(), { once: true });
  });
// A phone cannot open the address of this very machine.
export const reachable = (address: string | undefined) => {
  if (!address || !URL.canParse(address)) return;
  const { hostname, origin, protocol } = new URL(address);
  return /^https?:$/.test(protocol) &&
    hostname.includes(".") &&
    !/^(?:127\.|0\.0\.0\.0$)/.test(hostname)
    ? origin
    : undefined;
};

export function greenlight(
  bb: BbPluginApi,
  options: () => Options,
  key: () => Promise<string | undefined>,
) {
  const memo = memory(bb);
  const invitation = pairing();
  const cards = store(bb);
  const t = () => texts[options().language];
  let state: State = "connecting";
  let bot: Bot | undefined;
  let paired = false;
  let place: Place | undefined;
  let desk: Approvals | undefined;
  let chats: Rooms | undefined;
  let all: Feed | undefined;
  // Starts work on an update that belongs to a card.
  let take: ((update: Update) => boolean) | undefined;
  // Ends the current connection when the settings or the owner change.
  let restart = new AbortController();
  const wake = () => {
    state = "connecting";
    restart.abort();
    restart = new AbortController();
  };

  async function handle(api: Api, binding: Binding, raw: unknown) {
    const m = stray.safeParse(raw).data;
    const { ownerId } = binding;
    if (!m || m.from.id !== ownerId || m.chat.id !== ownerId) return;
    const start = /^\/start\b/.test(m.text ?? "");
    await api("sendRichMessage", {
      chat_id: ownerId,
      rich_message: literalArticle(start ? t().hello : t().replyHint),
    });
    // The owner may have blocked the bot before.
    if (start) await desk?.retry();
  }

  async function serve(
    token: string,
    api: Api,
    binding: Binding,
    username: string,
    signal: AbortSignal,
  ) {
    const working = new Set<Promise<void>>();
    const track = (work: () => Promise<void> | undefined) => {
      const job = (async () => work())()
        .catch((error) => {
          if (!signal.aborted)
            bb.log.warn("A message was not handled: " + failureCode(error));
        })
        .finally(() => working.delete(job));
      working.add(job);
    };
    const places = await rooms(
      ...([bb, api, binding, username, signal, t] as const),
      async () => (await desk?.projects()) ?? [],
      () => all,
    );
    const zone = () =>
      options().timeZone ||
      place?.zone ||
      Intl.DateTimeFormat().resolvedOptions().timeZone;
    const address = () => options().address ?? place?.address;
    const silent = () => isQuiet(options().quietHours, zone());
    const current = approvals(bb, binding.ownerId, api, signal, {
      texts: t,
      rooms: places,
      botId: binding.botId,
      queue: () => options().queue,
      ...{ address, silent },
      async transcribe(item) {
        const file = await recording(token, api, item, signal);
        const { text } = await bb.sdk.system.transcribeVoice({ file, signal });
        return text.trim() || undefined;
      },
    });
    const projects = await feed(bb, api, binding, username, signal, {
      texts: t,
      language: () => options().language,
      waiting: current.waiting,
      requests: () => options().topics,
      lasting: botApi(token, new AbortController().signal),
      ...{ zone, address, silent },
    });
    desk = current;
    chats = places;
    all = projects;
    // An answer is saved before the update is forgotten.
    take = (update) => {
      const run =
        current.click(update.callback_query) ??
        places.click(update.callback_query) ??
        projects.click(update.callback_query) ??
        current.reply(update.message) ??
        places.command(update.message) ??
        projects.command(update.message);
      if (run) track(run);
      return !!run;
    };
    let offset = await memo.offset();
    let failures = 0;
    // The first answer comes at once, so the state is right from the start.
    let confirmed = false;
    // The requests come first.
    track(() => current.tick().then(projects.tick));
    try {
      if (options().shared) {
        state = "running";
        await settled(signal);
        return;
      }
      while (!signal.aborted) {
        let batch: z.infer<typeof updates>;
        try {
          batch = updates.parse(
            await api("getUpdates", {
              offset,
              timeout: confirmed ? 20 : 0,
              limit: 100,
              allowed_updates: ["message", "callback_query"],
            }),
          );
        } catch (error) {
          if (signal.aborted) return;
          if (!(error instanceof BotError) || [401, 409].includes(error.code))
            throw error;
          confirmed = false;
          state = "retrying";
          const pause = Math.max(error.delay, Math.min(60, 2 ** ++failures));
          await sleep(pause * 1000, undefined, { signal });
          continue;
        }
        state = "running";
        if (failures) track(current.retry);
        failures = 0;
        confirmed = true;
        for (const update of batch) {
          if (signal.aborted) return;
          if (update.update_id < offset) continue;
          const taken = take(update);
          offset = update.update_id + 1;
          await memo.advance(offset);
          if (!taken) track(() => handle(api, binding, update.message));
        }
      }
    } finally {
      desk = undefined;
      chats = undefined;
      all = undefined;
      take = undefined;
      await Promise.all([...working, projects.idle()]);
    }
  }

  async function connect(signal: AbortSignal) {
    const token = await key();
    bot = undefined;
    paired = false;
    if (!options().enabled) state = "off";
    else if (!token) state = "key";
    else if (!botOf(token)) state = "badKey";
    else {
      state = "connecting";
      const api = botApi(token, signal);
      bot = await whoami(api);
      const { shared } = options();
      if (!shared) {
        const { url } = z
          .object({ url: z.string() })
          .parse(await api("getWebhookInfo"));
        if (url) throw new BotError(409);
      }
      let binding = await memo.binding(bot.id);
      if (!binding) {
        state = "pairing";
        // Cards of a previous owner mean nothing in the new dialog.
        cards.clear();
        binding = await invitation.run(shared ? undefined : api, bot, signal);
        signal.throwIfAborted();
        await memo.pair(binding);
        state = "connecting";
        await createQueue().catch(() => {});
        await directMessages(
          api,
          binding.ownerId,
          signal,
        )("sendRichMessage", {
          rich_message: literalArticle(t().hello),
        }).catch(() => {});
      }
      place = await memo.place();
      paired = true;
      await serve(token, api, binding, bot.username, signal);
      return;
    }
    // Nothing to do until the owner changes the settings.
    await settled(signal);
  }

  async function createQueue() {
    const { queue, language } = options();
    const name = language === "ru" ? "Согласования" : "Approvals";
    if (isProject(queue)) await tracker(bb).create(queue, name);
    await desk?.tick();
  }

  // What happens in BB between two rounds of the feed.
  const late = (error: unknown) =>
    bb.log.warn(
      "An event of BB was missed: " +
        (error instanceof Error ? error.name : "unknown"),
    );
  bb.events.on("thread.idle", ({ thread, lastAssistantText }) =>
    all?.ended(thread, lastAssistantText).catch(late),
  );
  bb.events.on("thread.failed", ({ thread, error }) =>
    all?.ended(thread, error, true).catch(late),
  );
  for (const event of [
    "thread.active",
    "thread.archived",
    "interaction.pending",
  ] as const)
    bb.events.on(event, ({ thread }) => all?.changed(thread));

  bb.background.service("telegram", {
    async start(signal) {
      let failures = 0;
      while (!signal.aborted) {
        const active = AbortSignal.any([signal, restart.signal]);
        try {
          await connect(active);
          failures = 0;
        } catch (error) {
          if (active.aborted) continue;
          const code = error instanceof BotError ? error.code : -1;
          if (code === 401 || code === 404) state = "badKey";
          else if (code === 409) state = "conflict";
          else state = "retrying";
          bb.log.warn(
            "The bot has stopped: " +
              (code < 0 ? "an unexpected answer" : failureCode(error)),
          );
          // A wrong key stays wrong. The other program may go away.
          if (state === "badKey") await settled(active);
          else {
            const pause =
              state === "conflict" ? 60 : Math.min(60, 2 ** ++failures);
            await sleep(pause * 1000, undefined, { signal: active }).catch(
              () => {},
            );
          }
        }
      }
    },
  });

  return {
    wake,
    // Another queue needs no new connection.
    look: () => void desk?.tick(),
    // Agents hear about the queue only when somebody reads it.
    ready: () =>
      paired && options().enabled && desk?.status().trouble !== "noTasks",
    status(): Status {
      const { language, queue } = options();
      const { trouble, ...counts } = desk?.status() ?? { open: 0, unsent: 0 };
      return {
        ...{ language, state, queue, ...counts },
        rooms: chats?.status() ?? [],
        ...(all?.status() && { feed: all.status() }),
        ...(trouble && { trouble }),
        ...(bot && { bot: { name: bot.name, username: bot.username } }),
      };
    },
    paired: () => paired,
    link: () => invitation.link,
    async invite(next?: Place) {
      const link = invitation.invite();
      if (link && next) {
        place = { zone: next.zone, address: reachable(next.address) ?? "" };
        await memo.settle(place);
      }
      return link;
    },
    async release() {
      await memo.forget();
      wake();
    },
    createQueue,
    async disconnect(project: string) {
      if (!chats) throw Error("The bot is not working");
      await chats.disconnect(project);
    },
    async stopFeed() {
      if (!all) throw Error("The bot is not working");
      await all.stop();
    },
    // Sends a task to the owner when its question is short enough for a card.
    // Otherwise says what is wrong.
    async ask(key: string, form: Form): Promise<string | undefined> {
      const { queue } = options();
      const name = key.trim().toUpperCase();
      if (name !== queue && !(isProject(queue) && name.startsWith(queue + "-")))
        return `The user reads only the queue ${queue}.`;
      const { taskOf, comments, submit } = tracker(bb);
      const task = await taskOf(name);
      if (!task) return `There is no task ${name}.`;
      const question = (await comments(task.id)).at(-1);
      if (question?.kind !== "agent")
        return `Write the question first: bb tasks comment ${name} --body '<question>'`;
      const wrong = complaint(question.body, form);
      if (wrong) return wrong;
      forms(bb).set(question.id, form);
      await submit(task.id);
      void desk?.tick();
    },
    async draw(topic: string, emoji: string) {
      if (!all) throw Error("The bot is not working");
      return all.draw(topic, emoji);
    },
    // Whether an update from the other plugin was meant for Greenlight.
    receive(raw: unknown) {
      const update = updateSchema.safeParse(raw).data;
      if (!update || !options().enabled || !options().shared) return false;
      return invitation.offer(update) || !!take?.(update);
    },
  };
}
