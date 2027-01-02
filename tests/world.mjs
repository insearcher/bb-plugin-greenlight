import assert from "node:assert/strict";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { approvals } from "../lib/approvals.ts";
import { BotError } from "../lib/telegram.ts";
import { texts } from "../lib/texts.ts";
import { fakeTasks, owner, textOf } from "./tasks.mjs";

// The cards alone, on top of simulated BB Tasks and Telegram.
export { owner };

export function world(t, { transcribe = async () => undefined } = {}) {
  const calls = [];
  const tasks = fakeTasks();
  const flags = Object.assign(tasks.flags, {
    queue: "OK",
    silent: false,
    language: "en",
    address: "https://demo.getbb.app",
  });
  const { bb, harness } = createFakePluginHost({
    pluginId: "greenlight",
    sdk: { plugins: tasks.sdk },
  });
  t.after(() => harness.lifecycle.dispose());
  t.mock.method(globalThis, "fetch", tasks.download);
  const logs = [];
  bb.log.warn = (text) => logs.push(text);
  let id = 100;
  async function api(method, body) {
    calls.push({ method, body: { ...body } });
    if (method === "answerCallbackQuery") return true;
    assert.equal(body.chat_id, owner);
    if (flags.dislikes?.(body)) throw new BotError(400);
    if (flags.telegram && method === "sendRichMessage") id++;
    if (flags.telegram) throw flags.telegram;
    return {
      message_id: body.message_id ?? ++id,
      chat: { id: owner, type: "private" },
      ...(method === "sendPhoto" && { photo: [{ file_id: "f" }] }),
      ...(method === "sendVideo" && { video: { file_id: "f" } }),
      ...(method === "sendDocument" && { document: { file_id: "f" } }),
    };
  }
  const lifetimes = [];
  t.after(() => lifetimes.forEach((x) => x.abort()));
  const make = () => {
    const lifetime = new AbortController();
    lifetimes.push(lifetime);
    const desk = approvals(bb, owner, api, lifetime.signal, {
      queue: () => flags.queue,
      texts: () => texts[flags.language],
      silent: () => flags.silent,
      address: () => flags.address,
      transcribe,
    });
    return { ...desk, stop: () => lifetime.abort() };
  };
  const db = () => bb.storage.database();
  const f = {
    ...tasks,
    ...{ bb, calls, make, logs },
    approvals: make(),
    tick: () => f.approvals.tick(),
    // The pause before a repeated card is over.
    async later() {
      db().prepare("UPDATE requests SET due=0 WHERE state='wait'").run();
      await f.tick();
    },
    sent: (method) => calls.filter((c) => c.method === method),
    // The dialog as the owner sees it: every message with its last edit.
    cards() {
      const cards = new Map();
      let next = 100;
      for (const { method, body } of calls) {
        if (method === "sendRichMessage") cards.set(++next, body);
        if (["sendPhoto", "sendVideo", "sendDocument"].includes(method)) next++;
        if (method === "editMessageText") cards.set(body.message_id, body);
        if (method === "deleteMessage") cards.delete(body.message_id);
      }
      return [...cards]
        .filter(([, b]) => b.reply_markup)
        .map(([message, b]) => {
          const buttons = b.reply_markup.inline_keyboard.flat();
          return {
            ...{ message, text: textOf(b.rich_message), raw: b },
            labels: buttons.map((x) => x.text),
            data: buttons.map((x) => x.callback_data ?? x.url),
          };
        });
    },
    card: (n = -1) => f.cards().at(n),
    press(label, patch, n) {
      const c = f.card(n);
      const data = c.data[c.labels.indexOf(label)];
      assert.ok(data, label);
      return {
        ...{ id: "query", data, from: { id: owner, is_bot: false } },
        message: {
          message_id: c.message,
          chat: { id: owner, type: "private" },
        },
        ...patch,
      };
    },
    async click(press) {
      const run = f.approvals.click(
        typeof press === "string" ? f.press(press) : press,
      );
      assert.ok(run);
      await run();
      return f.sent("answerCallbackQuery").at(-1).body.text;
    },
    words: (text, patch) => ({
      ...{ message_id: 900, from: { id: owner, is_bot: false }, text },
      chat: { id: owner, type: "private" },
      reply_to_message: { message_id: f.card().message },
      ...patch,
    }),
    async write(text, patch) {
      const run = f.approvals.reply(f.words(text, patch));
      assert.ok(run);
      await run();
    },
    said: () => textOf(f.sent("sendRichMessage").at(-1).body.rich_message),
    rows: () => db().prepare("SELECT * FROM requests ORDER BY rowid").all(),
    states: () => f.rows().map((r) => r.state),
  };
  return f;
}
