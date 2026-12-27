import test from "node:test";
import assert from "node:assert/strict";
import { pairing } from "../lib/connection.ts";
import {
  botId,
  person,
  pluginWorld,
  secretOf,
  stranger,
  token,
  write,
} from "./plugin-world.mjs";

const pause = (ms = 50) => new Promise((done) => setTimeout(done, ms));
const pressed = (f, update_id, label, from = person) => {
  const card = f.calls.findLast((c) => c.body.reply_markup);
  const button = card.body.reply_markup.inline_keyboard
    .flat()
    .find((b) => b.text === label);
  return {
    update_id,
    callback_query: {
      id: "q" + update_id,
      from,
      data: button.callback_data,
      message: {
        message_id: card.message,
        chat: { id: from.id, type: "private" },
      },
    },
  };
};

test("a key, a link and Start turn an empty plugin into the owner's bot", async (t) => {
  const f = await pluginWorld(t, { paired: false });
  f.projects.pop();
  await f.state("key");
  assert.equal(f.fetch.mock.callCount(), 0);
  assert.match(await f.status(), /Paste the key of your bot/);
  assert.equal(await f.instructions(), undefined);
  const early = await f.cli(["setup"]);
  assert.equal(early.exitCode, 1);
  assert.match(early.stderr, /Paste the key/);

  await f.set({ botToken: token });
  await f.state("pairing");
  const waiting = await f.rpc("setup");
  assert.deepEqual(waiting.bot, { name: "Desk", username: "test_bot" });
  assert.equal(waiting.paired, false);
  assert.equal(waiting.link, undefined);
  // Nobody can become the owner before the link exists.
  assert.ok(!f.methods.includes("getUpdates"));
  const { url } = await f.invite();
  assert.match(url, /^https:\/\/t\.me\/test_bot\?start=[\w-]{24}$/);
  assert.equal((await f.rpc("setup")).link.url, url);

  f.push(
    write(100, stranger, "/start"),
    write(101, stranger, "/start " + "a".repeat(24)),
    write(102, stranger, "hello"),
    write(103, person, "/start " + secretOf(url)),
  );
  await f.ready();
  assert.match(f.said()[0], /^Done\. When an agent needs your decision/);
  const setup = await f.rpc("setup");
  assert.equal(setup.paired, true);
  assert.equal(setup.link, undefined);
  // The queue is there for the first request.
  assert.deepEqual(f.projects.at(-1).prefix, "OK");
  assert.equal(f.projects.at(-1).name, "Approvals");
  assert.match(await f.status(), /@test_bot is working\.\nQueue OK · /);

  // The used link gives nothing to the next person who presses it.
  f.push(
    write(104, stranger, "/start " + secretOf(url)),
    write(105, stranger, "Show me the requests"),
    write(106, person, "Hello"),
  );
  await f.until(() => f.said().length === 2);
  assert.match(f.said()[1], /Reply to the card you want to answer/);
  assert.ok(f.calls.every((c) => c.body.chat_id === person.id));
  // The key is used only to call Telegram.
  const seen = [await f.status(), setup, f.harness.logEntries, f.calls];
  assert.ok(!JSON.stringify(seen).includes(token));
});

test("a request travels from an agent to the phone and back", async (t) => {
  const f = await pluginWorld(t, {
    transcribe: async ({ file }) => {
      assert.equal(await file.text(), "OggS");
      return { text: " Yes, go on " };
    },
  });
  const task = f.ask("OK-1", { projectId: "p1" });
  f.file(task, "post.md", "# Post");
  await f.ready();
  await f.until(() => f.calls.length === 2);
  assert.match(f.said()[0], /^OK-1 · Post to the channel/);
  assert.equal(f.calls[1].body.form.get("document").name, "post.md");
  assert.equal(
    f.calls[1].body.form.get("reply_parameters"),
    '{"message_id":501,"allow_sending_without_reply":true}',
  );
  // Localhost means nothing to a phone, so there is no such button.
  assert.equal(f.calls[0].body.reply_markup.inline_keyboard.length, 1);
  f.push(pressed(f, 20, "Yes", stranger), pressed(f, 21, "Yes"));
  await f.until(() => f.heard.length);
  assert.deepEqual(f.heard, ["OK-1: Yes"]);

  f.ask("OK-2");
  await f.restart();
  await f.until(() => f.said().at(-1).startsWith("OK-2"));
  // An update that was handled before the restart is not handled again.
  assert.equal(await f.bb.storage.kv.get("offset"), 22);
  assert.deepEqual(f.heard, ["OK-1: Yes"]);
  await f.until(async () => (await f.rpc("setup")).open === 1);
  f.push(
    write(30, person, undefined, {
      voice: { file_id: "v", duration: 3 },
      reply_to_message: { message_id: f.calls.at(-1).message },
    }),
  );
  await f.until(() => f.heard.length === 2);
  assert.equal(f.heard[1], "OK-2: Yes, go on");
});

test("agents learn the rule only while somebody reads the queue", async (t) => {
  const f = await pluginWorld(t);
  await f.ready();
  const rule = await f.instructions();
  assert.match(rule, /bb tasks list --project OK --status in_review/);
  assert.match(rule, /kind: "user"/);
  assert.ok(rule.length < 4000);
  assert.equal(
    await f.instructions({ kind: "fork", pluginId: "side-chat" }),
    undefined,
  );
  await f.set({ queue: "ask" });
  await f.ready();
  assert.match(await f.instructions(), /--project ASK /);
  await f.set({ queue: "OK-7" });
  await f.ready();
  assert.equal(await f.instructions(), undefined);
  await f.set({ queue: "OK", agentRules: false });
  await f.ready();
  assert.equal(await f.instructions(), undefined);
  await f.set({ agentRules: true });
  assert.ok(await f.instructions());
  await f.set({ enabled: false });
  await f.state("off");
  assert.equal(await f.instructions(), undefined);
});

test("without BB Tasks the owner is told what to turn on", async (t) => {
  const f = await pluginWorld(t);
  f.flags.down = true;
  f.flags.plugins = [];
  await f.until(async () =>
    /Tasks plugin is not running/.test(await f.status()),
  );
  // Then the queue does not work, and agents ask in the thread.
  assert.equal(await f.instructions(), undefined);
  f.flags.down = false;
  f.projects.pop();
  await f.rpc("createQueue");
  assert.equal(f.projects.at(-1).prefix, "OK");
  await f.rpc("createQueue");
  assert.equal(f.projects.length, 2);
  await f.until(async () => /waiting for you: 0/.test(await f.status()));
});

test("a wrong or foreign key says what to do and waits for another one", async (t) => {
  const f = await pluginWorld(t, { paired: false });
  await f.set({ botToken: "plain text" });
  await f.state("badKey");
  assert.equal(f.fetch.mock.callCount(), 0);
  f.flags.refuse.getMe = 401;
  await f.set({ botToken: token });
  await f.until(() => f.methods.length === 1);
  await f.state("badKey");
  await pause();
  // Nothing is repeated until the owner changes the key.
  assert.equal(f.methods.length, 1);
  assert.doesNotMatch(
    JSON.stringify([await f.status(), f.harness.logEntries]),
    /PRIVATE|zzzz/,
  );
  f.flags.refuse = {};
  f.flags.webhook = "https://example.org/hook";
  await f.set({ botToken: "80000:" + "y".repeat(34) });
  await f.state("conflict");
  assert.match(await f.status(), /Another program already uses this bot/);
  assert.ok(!f.methods.includes("getUpdates"));
  f.flags.webhook = "";
  await f.set({ botToken: token });
  await f.state("pairing");
});

test("the switch in the settings stops and starts the bot at once", async (t) => {
  const f = await pluginWorld(t);
  await f.ready();
  await f.set({ enabled: false });
  await f.state("off");
  const count = f.methods.length;
  await pause();
  assert.equal(f.methods.length, count);
  await f.set({ enabled: true });
  await f.ready();
  // The same owner, without a new link or a second greeting.
  assert.deepEqual(f.calls, []);
});

test("another bot needs its own owner, and a new owner inherits nothing", async (t) => {
  const f = await pluginWorld(t);
  f.ask("OK-1");
  await f.ready();
  await f.until(async () => (await f.rpc("setup")).open === 1);
  const old = pressed(f, 201, "Yes");
  await f.rpc("release");
  await f.state("pairing");
  assert.equal((await f.rpc("setup")).paired, false);
  const { url } = await f.invite();
  f.push(
    write(200, person, "Are you still mine?"),
    old,
    write(202, stranger, "/start " + secretOf(url)),
  );
  await f.ready();
  assert.equal((await f.bb.storage.kv.get("binding")).ownerId, stranger.id);
  await f.until(() => f.said().at(-1).startsWith("OK-1"));
  assert.equal(f.calls.at(-1).body.chat_id, stranger.id);
  // The card in the dialog of the previous owner is dead.
  f.push({ ...old, update_id: 203 });
  await pause();
  assert.deepEqual(f.heard, []);

  await f.set({ botToken: "80000:" + "y".repeat(34) });
  await f.state("pairing");
  assert.equal((await f.rpc("setup")).bot.username, "other_bot");
});

test("the browser of the owner tells the address and the time zone", async (t) => {
  const f = await pluginWorld(t, {
    paired: false,
    settings: { botToken: token },
  });
  await f.state("pairing");
  const { url } = await f.invite({
    zone: "Asia/Tokyo",
    address: "https://demo.getbb.app",
  });
  f.push(write(100, person, "/start " + secretOf(url)));
  await f.ready();
  assert.deepEqual(await f.bb.storage.kv.get("place"), {
    zone: "Asia/Tokyo",
    address: "https://demo.getbb.app",
  });
  f.ask("OK-1");
  await f.restart();
  await f.until(() => f.said().at(-1).startsWith("OK-1"));
  const [, [open]] = f.calls.at(-1).body.reply_markup.inline_keyboard;
  assert.equal(
    open.url,
    "https://demo.getbb.app/plugins/tasks/tasks/task/OK-1",
  );
  // The setting wins over what the browser has told.
  await f.set({ bbAddress: "https://other.example/", language: "ru" });
  f.ask("OK-2");
  await f.restart();
  await f.until(() => f.said().at(-1).startsWith("OK-2"));
  const [[yes], [other]] = f.calls.at(-1).body.reply_markup.inline_keyboard;
  assert.equal(yes.text, "Да");
  assert.equal(
    other.url,
    "https://other.example/plugins/tasks/tasks/task/OK-2",
  );
});

test("another plugin can share its bot and receive the messages itself", async (t) => {
  const f = await pluginWorld(t, {
    paired: false,
    settings: { botToken: token, sharedBot: true },
  });
  // The other plugin asks about every update and keeps what is not taken.
  const offer = async (update) => (await f.rpc("receive", { update })).taken;
  f.flags.webhook = "https://example.org/hook";
  await f.state("pairing");
  const { url } = await f.invite();
  assert.equal(await offer(write(1, person, "/start")), false);
  assert.equal(
    await offer(write(2, stranger, "/start " + "a".repeat(24))),
    false,
  );
  assert.equal(await offer(write(3, person, "/start " + secretOf(url))), true);
  await f.ready();
  assert.equal(
    await offer(write(4, stranger, "/start " + secretOf(url))),
    false,
  );
  f.ask("OK-1");
  f.ask("OK-2");
  await f.restart();
  await f.until(async () => (await f.rpc("setup")).open === 2);

  const card = f.calls.at(-1).message;
  const press = pressed(f, 8, "Yes");
  assert.equal(await offer(write(5, person, "Hello")), false);
  assert.equal(
    await offer(
      write(6, person, "Hello", { reply_to_message: { message_id: 5 } }),
    ),
    false,
  );
  assert.equal(
    await offer({ update_id: 7, callback_query: { data: "x" } }),
    false,
  );
  assert.equal(await offer("nonsense"), false);
  assert.equal(await offer(press), true);
  await f.until(() => f.heard.length === 1);
  assert.deepEqual(f.heard, ["OK-2: Yes"]);
  // Greenlight stays silent about messages for the other plugin.
  assert.doesNotMatch(f.said().join(), /Reply to the card/);
  assert.ok(!f.methods.includes("getUpdates"));
  assert.equal(
    await offer(
      write(9, person, "Too late", { reply_to_message: { message_id: card } }),
    ),
    true,
  );

  await f.set({ sharedBot: false });
  await f.state("conflict");
  assert.equal(await offer(press), false);
});

test("the settings refuse what cannot work", async (t) => {
  const f = await pluginWorld(t);
  for (const values of [
    { queue: "two words" },
    { quietHours: "25-9" },
    { quietHours: "night" },
    { timeZone: "Nowhere/City" },
    { bbAddress: "http://localhost:38886" },
    { bbAddress: "http://127.0.0.1:38886" },
    { bbAddress: "demo" },
  ])
    await assert.rejects(async () => f.set(values), JSON.stringify(values));
  await f.set({ queue: "", quietHours: "", timeZone: "Europe/Berlin" });
  await f.ready();
  assert.equal(await f.status(), "@test_bot is working.\n");
});

// The link itself, with a clock of its own.
function invitation() {
  let time = 1_000_000;
  const p = pairing(() => time);
  const updates = [];
  const offsets = [];
  const stop = new AbortController();
  let wake = () => {};
  const api = async (method, { offset, allowed_updates }) => {
    assert.equal(method, "getUpdates");
    assert.deepEqual(allowed_updates, ["message"]);
    offsets.push(offset);
    const fresh = () => updates.filter((u) => u.update_id >= (offset ?? 0));
    if (!fresh().length) await new Promise((resolve) => (wake = resolve));
    return fresh();
  };
  const me = { id: botId, username: "test_bot", name: "Desk" };
  const done = p.run(api, me, stop.signal);
  return {
    ...{ p, done, offsets, stop },
    pass: (ms) => (time += ms),
    push(...next) {
      updates.push(...next);
      wake();
    },
  };
}

test("only an own fresh Start with the current secret makes an owner", async () => {
  const f = invitation();
  await pause(20);
  assert.deepEqual(f.offsets, []); // without a link Telegram is not asked
  const secret = secretOf(f.p.invite().url);
  const start = "/start " + secret;
  f.push(
    write(1, stranger, secret),
    write(2, stranger, start, { chat: { id: -5, type: "group" } }),
    write(3, stranger, start, { chat: { id: person.id, type: "private" } }),
    write(4, { ...stranger, is_bot: true }, start),
    write(5, stranger, start, { forward_origin: { type: "user" } }),
    write(6, stranger, start, { via_bot: { id: 1 } }),
    write(7, stranger, start + " more"),
    { update_id: 8, edited_message: write(8, stranger, start).message },
  );
  await pause(20);
  assert.ok(f.p.link);
  f.push(write(9, person, start), write(10, stranger, start));
  assert.deepEqual(await f.done, {
    ...{ botId, ownerId: person.id, offset: 10, pairedAt: 1000 },
  });
  assert.equal(f.p.link, undefined);
  assert.equal(f.p.invite(), undefined);
});

test("a link lives fifteen minutes and a new one cancels the old", async () => {
  const f = invitation();
  const first = f.p.invite();
  assert.equal(first.until, 1_000_000 + 15 * 60_000);
  const second = f.p.invite();
  assert.notEqual(second.url, first.url);
  f.push(write(1, stranger, "/start " + secretOf(first.url)));
  await pause(20);
  assert.ok(f.p.link);
  f.pass(15 * 60_000);
  assert.equal(f.p.link, undefined);
  f.push(write(2, person, "/start " + secretOf(second.url)));
  await pause(20);
  const third = f.p.invite();
  await pause(20);
  f.push(write(3, person, "/start " + secretOf(third.url)));
  assert.equal((await f.done).ownerId, person.id);
});

test("a stopped service leaves nobody waiting", async () => {
  for (const linked of [false, true]) {
    const f = invitation();
    await pause(20);
    if (linked) f.p.invite();
    f.stop.abort();
    f.push(write(1, person, "hello"));
    await assert.rejects(f.done);
    assert.equal(f.p.invite(), undefined);
  }
});
