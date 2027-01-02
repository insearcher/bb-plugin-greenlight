import { randomBytes } from "node:crypto";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { clip, literalArticle } from "./article.ts";
import type { Binding } from "./connection.ts";
import type { Feed } from "./feed.ts";
import {
  directMessages,
  messages,
  refused,
  type Api,
  type Place,
} from "./telegram.ts";
import type { RoomStatus, Texts } from "./texts.ts";

const positive = z.int().positive();
const roomSchema = z.object({
  // The project in BB whose requests come here, and its name at that time.
  project: z.string(),
  name: z.string(),
  chat: z.int().negative(),
  topic: positive.optional(),
  title: z.string(),
  // Telegram has refused the last card for this place.
  lost: z.boolean().optional(),
});
export type Room = z.infer<typeof roomSchema>;
// The groups belong to one bot and one owner. Another owner inherits nothing.
const savedSchema = z.object({
  botId: positive,
  ownerId: positive,
  rooms: z.array(roomSchema),
});
const key = "rooms";

const group = z.object({
  id: z.int().negative(),
  type: z.enum(["group", "supergroup"]),
  title: z.string().default(""),
  username: z.string().optional(),
  is_forum: z.boolean().optional(),
});
const command = z.object({
  message_id: positive,
  from: z.object({ id: positive }),
  chat: z.union([
    group,
    z.object({ id: positive, type: z.literal("private") }),
  ]),
  text: z.string(),
  // Anonymous administrators write on behalf of the group.
  sender_chat: z.unknown().optional(),
  forward_origin: z.never().optional(),
  via_bot: z.never().optional(),
  message_thread_id: positive.optional(),
  is_topic_message: z.boolean().optional(),
  // Outside of a reply this is the message that has opened the topic.
  reply_to_message: z
    .object({
      forum_topic_created: z.object({ name: z.string() }).optional(),
    })
    .optional(),
});
const choice = z.object({
  id: z.string().min(1),
  data: z.string().regex(/^gl:room:[a-f0-9]{16}:(?:\d+|no|all)$/),
  from: z.object({ id: positive }),
  message: z.object({
    message_id: positive,
    chat: z.object({ id: positive, type: z.literal("private") }),
  }),
});
// Only a topic has a place of its own. An ordinary thread of replies has not.
export const placeOf = (m: {
  chat: { id: number };
  is_topic_message?: boolean;
  message_thread_id?: number;
}): Place => ({
  chat: m.chat.id,
  ...(m.is_topic_message && { topic: m.message_thread_id }),
});
export const menuLife = 15 * 60_000;
// Telegram takes up to a hundred buttons.
const maxProjects = 90;
export const line = (text: string, limit: number) =>
  clip(text.replace(/[\p{C}\p{Zl}\p{Zp}\s]+/gu, " ").trim(), limit);

// The owner's command to this bot. In a group everybody can write one.
export type Command = z.infer<typeof command>;
export function commandOf(
  raw: unknown,
  name: string,
  username: string,
  ownerId: number,
): { from: "owner" | "other" | "nobody"; m: Command } | undefined {
  const m = command.safeParse(raw).data;
  const words = m && /^\/(\w+)(?:@(\w+))?$/.exec(m.text.trim());
  if (words?.[1].toLowerCase() !== name) return;
  const bot = (words[2] ?? username).toLowerCase();
  if (bot !== username.toLowerCase()) return;
  if (m!.sender_chat === undefined && m!.from.id === ownerId)
    return { from: "owner", m: m! };
  // Other people's commands are of interest only when they name the bot.
  if (!words[2] || m!.chat.type === "private") return;
  // Nobody can tell which administrator has written an anonymous one.
  return { from: m!.sender_chat === undefined ? "other" : "nobody", m: m! };
}

// Which project asks in which chat. The owner chooses it in Telegram: a command
// in the group or the topic, then a button in the owner's own dialog, so the
// group does not see the names of the other projects.
export type Rooms = Awaited<ReturnType<typeof rooms>>;
export async function rooms(
  bb: BbPluginApi,
  api: Api,
  { botId, ownerId }: Binding,
  username: string,
  signal: AbortSignal,
  texts: () => Texts,
  // Projects that have asked for something before.
  recent: () => Promise<string[]>,
  // The group with all projects, for those without a chat of their own.
  all: () => Feed | undefined = () => undefined,
) {
  const { kv } = bb.storage;
  const saved = savedSchema.safeParse(await kv.get(key)).data;
  let list =
    saved?.botId === botId && saved.ownerId === ownerId ? saved.rooms : [];
  const save = (next: Room[]) => {
    list = next;
    return kv.set(key, { botId, ownerId, rooms: list });
  };
  const menus = new Map<
    string,
    {
      place: Place;
      title: string;
      until: number;
      open: boolean;
      projects: { id: string; name: string }[];
      // How many of them, from the first, are in the short list.
      likely: number;
    }
  >();
  const dm = directMessages(api, ownerId, signal);
  const say = (place: Place, text: string, reply?: number) =>
    messages(
      api,
      place,
      signal,
    )("sendRichMessage", {
      ...(reply && {
        reply_parameters: {
          message_id: reply,
          allow_sending_without_reply: true,
        },
      }),
      rich_message: literalArticle(text),
    });

  async function offer(m: z.infer<typeof command>) {
    const t = texts().rooms;
    const { chat } = m;
    if (chat.type === "private")
      return void (await say({ chat: ownerId }, t.howTo(username)));
    const place = placeOf(m);
    const name = m.reply_to_message?.forum_topic_created?.name;
    const title = line(
      chat.title + (place.topic ? " · " + (name ?? t.topic) : ""),
      200,
    );
    const found = await bb.sdk.projects.list({ signal }).catch(() => undefined);
    if (!found?.length)
      return void (await say(
        { chat: ownerId },
        found ? t.noProjects : texts().queue.down,
      ));
    const before = await recent();
    const rank = ({ id }: { id: string }) => {
      const at = before.indexOf(id);
      return at < 0 ? before.length : at;
    };
    const projects = found
      .map(({ id, name }) => ({ id, name: line(name, 100) || id }))
      .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
      .slice(0, maxProjects);
    const likely = projects.filter(({ id }) => before.includes(id)).length;
    const nonce = randomBytes(8).toString("hex");
    for (const [old, { until }] of menus)
      if (until < Date.now()) menus.delete(old);
    const menu: Menu = {
      until: Date.now() + menuLife,
      ...{ place, title, projects, likely, open: !!chat.username },
    };
    menus.set(nonce, menu);
    await dm("sendRichMessage", view(nonce, menu, !likely));
  }
  // The projects that are likely to be meant, or all of them by name.
  function view(nonce: string, menu: Menu, all: boolean) {
    const t = texts().rooms;
    const { title, projects, likely, open } = menu;
    const short = !all && likely < projects.length;
    const button = (text: string, value: string | number) => [
      { text, callback_data: "gl:room:" + nonce + ":" + value },
    ];
    const shown = projects
      .map((project, i) => ({ ...project, i }))
      .slice(0, short ? likely : undefined);
    if (!short) shown.sort((a, b) => a.name.localeCompare(b.name));
    return {
      rich_message: {
        blocks: [
          t.choose(title),
          t.warning,
          ...(open ? [t.open] : []),
          ...(short ? [t.likely] : []),
        ].map((text) => ({ type: "paragraph", text })),
        skip_entity_detection: true,
      },
      reply_markup: {
        inline_keyboard: [
          ...shown.map(({ id, name, i }) =>
            button(
              list.some((r) => r.project === id) ? t.moves(name) : name,
              i,
            ),
          ),
          ...(short ? [button(t.all, "all")] : []),
          button(t.cancel, "no"),
        ],
      },
    };
  }

  type Menu = NonNullable<ReturnType<typeof menus.get>>;
  async function connect(card: number, menu: Menu, chosen: string) {
    const t = texts().rooms;
    const answer = (text: string) =>
      dm("editMessageText", {
        message_id: card,
        rich_message: literalArticle(text),
        reply_markup: { inline_keyboard: [] },
      });
    const project = menu.projects[Number(chosen)];
    if (!project) return void (await answer(t.canceled));
    const { title } = menu;
    let { place } = menu;
    const hello = () => say(place, t.hello(project.name));
    try {
      // The first message shows whether the bot may write there at all.
      await hello().catch((error) => {
        if (!refused(error) || !error.moved) throw error;
        place = { chat: error.moved };
        return hello();
      });
    } catch {
      signal.throwIfAborted();
      return void (await answer(t.closed(title, username)));
    }
    await save([
      ...list.filter((r) => r.project !== project.id),
      { project: project.id, name: project.name, title, ...place },
    ]);
    await answer(t.connected(project.name, title));
  }

  return {
    status: (): RoomStatus[] =>
      list.map(({ project, name, title, lost }) => ({
        ...{ project, name, title, lost: !!lost },
      })),
    // BB itself knows the projects of the threads that have written in the
    // request. When it does not, or they are of different projects, the request
    // belongs to none: it comes to the owner's dialog, or to the topic for such
    // requests.
    async of(threads: (string | undefined)[]): Promise<Room | undefined> {
      if (!list.length && !all()?.asks()) return;
      const found = await Promise.all(
        threads.map(async (threadId) =>
          threadId
            ? bb.sdk.threads.get({ threadId, signal }).then(
                (thread) => thread.projectId,
                () => undefined,
              )
            : undefined,
        ),
      );
      const [first, ...others] = new Set(found);
      const project = others.length ? undefined : first;
      return (
        list.find((r) => r.project === project) ?? (await all()?.room(project))
      );
    },
    connected: (chat: number) =>
      list.some((r) => r.chat === chat) || !!all()?.asks(chat),
    // Whether Telegram has taken the last card for this place.
    async mark({ project }: Room, error?: unknown) {
      const lost = !!error;
      const own = list.find((r) => r.project === project);
      if (!own) await all()?.mark(project, error);
      else if (!!own.lost !== lost)
        await save(list.map((r) => (r === own ? { ...r, lost } : r)));
    },
    // The group is the same, only its ID is new. It had no topics before.
    async moved(from: number, to: number) {
      if (list.some((r) => r.chat === from))
        await save(
          list.map((r) =>
            r.chat === from ? { ...r, chat: to, topic: undefined } : r,
          ),
        );
    },
    disconnect: (project: string) =>
      save(list.filter((r) => r.project !== project)),
    // The owner's command in the chat where the requests should come.
    command(raw: unknown) {
      const found = commandOf(raw, "approvals", username, ownerId);
      if (!found) return;
      const { from, m } = found;
      if (from === "owner") return () => offer(m);
      return async () => {
        if (from === "nobody")
          await say(placeOf(m), texts().rooms.anonymous, m.message_id);
      };
    },
    click(raw: unknown) {
      const c = choice.safeParse(raw).data;
      if (!c || c.from.id !== ownerId || c.message.chat.id !== ownerId) return;
      const [, , nonce, chosen] = c.data.split(":");
      const menu = menus.get(nonce);
      // The full list is the same menu with more buttons.
      if (chosen !== "all") menus.delete(nonce);
      const fresh = menu && menu.until > Date.now() ? menu : undefined;
      return async () => {
        await api("answerCallbackQuery", {
          callback_query_id: c.id,
          ...(!fresh && { text: texts().rooms.expired }),
        }).catch(() => {});
        const { message_id } = c.message;
        if (fresh && chosen === "all")
          await dm("editMessageText", {
            message_id,
            ...view(nonce, fresh, true),
          }).catch((error) => {
            // The button was pressed twice.
            if (!refused(error) || !error.same) throw error;
          });
        else if (fresh) await connect(message_id, fresh, chosen);
      };
    },
  };
}
