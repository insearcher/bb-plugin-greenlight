import assert from "node:assert/strict";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import register from "../server.ts";
import { fakeTasks, owner, textOf } from "./tasks.mjs";

// The whole plugin with the bot of another plugin, and a Telegram that has
// groups, topics and rights. Every chat numbers its messages on its own.
export const botId = 70000;
export const forum = -1001;
export const team = -2002;
export const person = { id: owner, is_bot: false, first_name: "Me" };
export const stranger = { id: 777, is_bot: false, first_name: "Stranger" };
// What Telegram puts in place of an administrator who stays anonymous.
export const anonymous = {
  id: 1087968824,
  is_bot: true,
  username: "GroupAnonymousBot",
};

export async function groupsWorld(t, { transcribe, settings } = {}) {
  const tasks = fakeTasks();
  const flags = tasks.flags;
  const threads = { thr_a: "proj_a", thr_b: "proj_b" };
  const projects = [
    { id: "proj_a", name: "Shop" },
    { id: "proj_b", name: "Blog" },
  ];
  const looked = [];
  // How many calls to BB and Telegram have begun or ended.
  let moves = 0;
  const watched =
    (call) =>
    async (...args) => {
      moves++;
      try {
        return await call(...args);
      } finally {
        moves++;
      }
    };
  // When the threads were pinned, which ones are archived, and what BB has
  // told them on behalf of the plugin.
  const pins = {};
  const archived = new Set();
  const told = [];
  // What else BB knows about a thread, and what it has said last.
  const info = {};
  const said = {};
  const thread = (id) => ({
    ...{ id, projectId: threads[id], pinnedAt: pins[id] ?? null },
    archivedAt: archived.has(id) ? 1 : null,
    ...{ title: "Thread " + id, titleFallback: null, originPluginId: null },
    ...{ parentThreadId: null, visibility: "visible", status: "idle" },
    ...{ hasPendingInteraction: false, statusChangedAt: 1 },
    ...{ latestAttentionAt: 1, lastReadAt: null, ...info[id] },
  });
  const { bb, harness } = createFakePluginHost({
    pluginId: "greenlight",
    settings: {
      botToken: botId + ":" + "z".repeat(34),
      sharedBot: true,
      bbAddress: "https://demo.getbb.app",
      ...settings,
    },
    sdk: {
      plugins: { ...tasks.sdk, callRpc: watched(tasks.sdk.callRpc) },
      projects: {
        list: async () => {
          if (flags.noProjects) throw Error("BB is down");
          return projects;
        },
      },
      threads: {
        get: async ({ threadId }) => {
          looked.push(threadId);
          if (!threads[threadId]) throw Error("No such thread");
          return thread(threadId);
        },
        list: async ({
          projectId,
          limit,
          offset,
          archived: old,
          hasParent,
        }) => {
          assert.equal(old, false);
          if (flags.noThreads || flags.broken?.includes(projectId))
            throw Error("BB is down");
          return Object.keys(threads)
            .filter((id) => !projectId || threads[id] === projectId)
            .filter((id) => !archived.has(id))
            .map(thread)
            .filter((x) => hasParent !== false || !x.parentThreadId)
            .slice(offset, offset + limit);
        },
        output: async ({ threadId }) => {
          if (flags.noOutput) throw Error("BB is down");
          return { output: said[threadId] ?? null };
        },
        send: async ({ threadId, input, mode }) => {
          assert.equal(mode, "steer-if-active");
          if (flags.noSend) throw Error("BB is down");
          told.push([threadId, input[0].text]);
        },
      },
      system: { transcribeVoice: transcribe ?? (async () => ({ text: "" })) },
    },
  });
  await bb.storage.kv.set("binding", {
    ...{ botId, ownerId: owner, offset: 8, pairedAt: 10 },
  });
  await bb.storage.kv.set("offset", 8);

  const chats = new Map();
  const chat = (id, patch) => {
    const made = { id, type: "supergroup", next: 1, messages: new Map() };
    chats.set(id, {
      ...{ ...made, topics: new Set(), closed: new Set() },
      ...{ names: new Map(), icons: new Map(), pinned: [], ...patch },
    });
    return chats.get(id);
  };
  chat(owner, { type: "private", next: 500 });
  chat(forum, { title: "Work", topics: new Set([7, 9]) });
  chat(team, { title: "Team", type: "group" });
  const toasts = [];
  const no = (code, description, parameters) =>
    Response.json(
      { ok: false, error_code: code, description, parameters },
      { status: code },
    );
  function telegram(method, body) {
    if (method === "getMe")
      return {
        ...{ id: botId, is_bot: true },
        ...{ username: "test_bot", first_name: "Desk" },
      };
    if (method === "getFile") return { file_path: "voice/file_1.oga" };
    if (method === "answerCallbackQuery") {
      toasts.push(body.text);
      return true;
    }
    if (method === "getForumTopicIconStickers") {
      if (flags.noIcons) return no(500, "Internal Server Error");
      // Some of them come with the sign for a coloured picture, some without.
      return [...["👀", "📁", "💡", "💎", "🦄"], ...["⚡", "💰", "✈️"]].map(
        (emoji) => ({ emoji, custom_emoji_id: "id-" + emoji }),
      );
    }
    const c = chats.get(Number(body.chat_id));
    if (!c) return no(400, "Bad Request: chat not found");
    if (c.pause) return no(429, "Too Many Requests", { retry_after: c.pause });
    if (c.outage) return no(c.outage, "Internal Server Error");
    if (c.moved)
      return no(
        400,
        "Bad Request: group chat was upgraded to a supergroup chat",
        { migrate_to_chat_id: c.moved },
      );
    if (c.kicked)
      return no(403, "Forbidden: bot was kicked from the supergroup chat");
    if (method === "getChatMemberCount") return c.people ?? 2;
    if (method === "getChatMember") {
      assert.equal(body.user_id, botId);
      return { status: "administrator", ...c.rights };
    }
    if (method === "createForumTopic" && flags.badNames?.includes(body.name))
      return no(400, "Bad Request: no such name");
    if (method === "createForumTopic") {
      if (!c.rights?.can_manage_topics)
        return no(400, "Bad Request: not enough rights to create a topic");
      if (flags.badIcons && body.icon_custom_emoji_id)
        return no(400, "Bad Request: invalid custom emoji identifier");
      const id = c.next++;
      c.topics.add(id);
      c.names.set(id, body.name);
      c.icons.set(id, body.icon_custom_emoji_id);
      return { message_thread_id: id, name: body.name, icon_color: 7322096 };
    }
    if (method === "editForumTopic") {
      const id = body.message_thread_id;
      if (!c.topics.has(id))
        return no(400, "Bad Request: message thread not found");
      if (c.icons.get(id) === body.icon_custom_emoji_id)
        return no(400, "Bad Request: TOPIC_NOT_MODIFIED");
      c.icons.set(id, body.icon_custom_emoji_id);
      return true;
    }
    if (method === "pinChatMessage") {
      assert.equal(body.disable_notification, true);
      if (!c.rights?.can_pin_messages)
        return no(400, "Bad Request: not enough rights to pin a message");
      c.pinned.push(body.message_id);
      return true;
    }
    const receipt = (id, sent) => ({
      message_id: id,
      chat: { id: c.id, type: c.type },
      ...sent,
    });
    if (flags.dislikes?.(body)) return no(400, "Bad Request: no");
    if (method.startsWith("send") && flags.noLinks)
      if (/"reply_markup":.*"url"/.test(JSON.stringify(body)))
        return no(400, "Bad Request: BUTTON_URL_INVALID");
    if (method.startsWith("send")) {
      const topic = body.message_thread_id && Number(body.message_thread_id);
      if (topic && !c.topics.has(topic))
        return no(400, "Bad Request: message thread not found");
      if (c.closed.has(topic)) return no(400, "Bad Request: TOPIC_CLOSED");
      const id = c.next++;
      c.messages.set(id, { ...body, topic });
      return receipt(id, {
        ...(method === "sendDocument" && { document: { file_id: "f" } }),
      });
    }
    const id = Number(body.message_id);
    const old = c.messages.get(id);
    if (!old) return no(400, "Bad Request: message to edit not found");
    if (method === "deleteMessage") return c.messages.delete(id);
    if (flags.noLinks && /"url"/.test(JSON.stringify(body.reply_markup)))
      return no(400, "Bad Request: BUTTON_URL_INVALID");
    const now = { ...old, ...body };
    if (JSON.stringify(now) === JSON.stringify(old))
      return no(
        400,
        "Bad Request: message is not modified: specified new message content and reply markup are exactly the same",
      );
    c.messages.set(id, now);
    return receipt(id);
  }
  const calls = [];
  const answerFetch = async (target, params) => {
    const url = String(target);
    if (!url.startsWith("https://api.telegram.org/"))
      return tasks.download(target);
    if (url.includes("/file/bot")) return new Response("OggS");
    const method = url.split("/").at(-1);
    const body =
      params.body instanceof FormData
        ? Object.fromEntries(params.body)
        : JSON.parse(params.body);
    calls.push({ method, body });
    await flags.during?.(method);
    const result = telegram(method, body);
    // The request has arrived, but the answer finds nobody.
    if (params.signal?.aborted) throw params.signal.reason;
    if (
      (flags.lost === method && Number(body.chat_id) !== owner) ||
      (flags.lostReceipt && method === "sendRichMessage")
    )
      return new Response("Bad gateway", { status: 502 });
    return result instanceof Response
      ? result
      : Response.json({ ok: true, result });
  };
  t.mock.method(globalThis, "fetch", watched(answerFetch));

  await register(bb);
  let service = harness.behavior.runService("telegram");
  const stop = async () => {
    service.controller.abort();
    await service.done;
  };
  t.after(async () => {
    await stop();
    await harness.lifecycle.dispose();
  });
  const rpc = (method, input = null) => harness.behavior.callRpc(method, input);
  const until = async (check) => {
    for (let i = 0; i < 300; i++) {
      const value = await check();
      if (value) return value;
      await new Promise((done) => setTimeout(done, 10));
    }
    assert.fail("Timed out: " + JSON.stringify(await rpc("setup")));
  };
  const ready = () =>
    until(async () => (await rpc("setup")).state === "running");
  await ready();
  const db = () => bb.storage.database();
  let update = 100;
  // The plugin works on after it has taken an update. It is done when nothing
  // has happened for a moment, however busy this computer is.
  const settle = async () => {
    for (let quiet = 0, seen = moves; quiet < 3; seen = moves) {
      await new Promise((done) => setTimeout(done, 10));
      quiet = seen === moves ? quiet + 1 : 0;
    }
  };
  const f = {
    ...tasks,
    ...{ bb, harness, rpc, until, ready, looked, threads, projects },
    ...{ pins, archived, told, info, said, thread },
    boards: tasks.projects,
    ...{ chats, chat, calls, toasts, settle },
    tick: () => rpc("createQueue"),
    // The pauses before the next attempt and the next check are over.
    async later() {
      db().prepare("UPDATE requests SET due=0 WHERE state<>'closed'").run();
      await f.tick();
    },
    rows: () =>
      db()
        .prepare("SELECT * FROM requests ORDER BY rowid")
        .all()
        .map((r) => ({ ...r, ...JSON.parse(r.payload) })),
    async restart(old) {
      await stop();
      await old?.(db());
      service = harness.behavior.runService("telegram");
      await ready();
      await f.tick();
    },
    // What people see in a chat: number, topic, text and buttons.
    in: (id) =>
      [...chats.get(id).messages].map(([message, m]) => ({
        message,
        topic: m.topic,
        text: m.rich_message ? textOf(m.rich_message) : m.document?.name,
        labels: (m.reply_markup?.inline_keyboard ?? [])
          .flat()
          .map((b) => b.text),
        raw: m,
      })),
    last: (id) => f.in(id).at(-1),
    card: (id, key) => f.in(id).find((m) => m.text.startsWith(key + " ")),
    async offer(fields) {
      const { taken } = await rpc("receive", {
        update: { update_id: update++, ...fields },
      });
      await settle();
      return taken;
    },
    write(id, from, text, { topic, to, ...fields } = {}) {
      const { type, title, username, is_forum } = chats.get(id);
      return f.offer({
        message: {
          message_id: chats.get(id).next++,
          from,
          chat: { id, type, title, username, is_forum },
          ...(text && { text }),
          ...(topic && {
            message_thread_id: topic,
            is_topic_message: true,
            reply_to_message: {
              message_id: topic,
              forum_topic_created: { name: "Topic " + topic },
            },
          }),
          ...(to && { reply_to_message: f.quoted(id, to) }),
          ...fields,
        },
      });
    },
    // Telegram repeats the message that somebody replies to, with its buttons.
    quoted(id, message_id, from = { id: botId, is_bot: true }) {
      const { reply_markup } = chats.get(id).messages.get(message_id) ?? {};
      return { message_id, from, ...(reply_markup && { reply_markup }) };
    },
    press(id, card, label, from = person) {
      const button = card.raw.reply_markup.inline_keyboard
        .flat()
        .find((b) => b.text === label || b.text.startsWith(label + " · "));
      assert.ok(button, label);
      return f.offer({
        callback_query: {
          ...{ id: "q", from, data: button.callback_data },
          message: {
            message_id: card.message,
            chat: { id, type: chats.get(id).type },
          },
        },
      });
    },
    // The way the owner goes.
    async connect(id, project, topic) {
      assert.equal(
        await f.write(id, person, "/approvals@test_bot", { topic }),
        true,
      );
      const all = f.last(owner).labels.indexOf("All projects");
      if (all >= 0) await f.press(owner, f.last(owner), "All projects");
      assert.equal(await f.press(owner, f.last(owner), project), true);
    },
    // A request of the agent from this thread.
    request(key, threadId = "thr_a", patch) {
      const task = f.ask(key, patch);
      f.comments.findLast((c) => c.kind === "agent").threadId = threadId;
      return task;
    },
  };
  return f;
}
