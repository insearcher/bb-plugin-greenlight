import test from "node:test";
import assert from "node:assert/strict";
import { owner } from "./tasks.mjs";
import {
  anonymous,
  forum,
  groupsWorld,
  person,
  stranger,
  team,
} from "./groups-world.mjs";

const group = -1001234;
const minute = 60_000;
const hour = 60 * minute;

// A group with topics where the bot has its two rights. The rounds of the feed
// and the clock are in the hands of the test.
async function feedWorld(t, { connect = true, settings, before } = {}) {
  let tick;
  const wait = setTimeout;
  t.mock.method(globalThis, "setTimeout", (run, ms, ...rest) => {
    if (ms !== 15_000) return wait(run, ms, ...rest);
    tick = run;
    return { unref() {} };
  });
  let shift = 0;
  const now = Date.now;
  t.mock.method(Date, "now", () => now() + shift);
  const f = await groupsWorld(t, {
    settings: { timeZone: "UTC", quietHours: "", ...settings },
  });
  const rights = { can_manage_topics: true, can_pin_messages: true };
  f.chat(group, { title: "Projects", is_forum: true, rights, people: 2 });
  Object.assign(f, {
    async round(ms = 0) {
      shift += ms;
      const run = tick;
      tick = undefined;
      run?.();
      await f.settle();
    },
    async emit(event, id, fields) {
      const thread = { ...f.thread(id), createdAt: 1 };
      await f.harness.behavior.emitThreadEvent(event, { thread, ...fields });
      await f.settle();
    },
    // The thread ends its turn with these words.
    async finish(id, text, patch) {
      f.said[id] = text;
      const at = Date.now();
      const times = { statusChangedAt: at, latestAttentionAt: at };
      f.info[id] = { ...f.info[id], status: "idle", ...times, ...patch };
      await f.emit("thread.idle", id, { lastAssistantText: text });
    },
    topic: (name) =>
      [...f.chats.get(group).names].find(([, n]) => n === name)?.[0],
    // What a topic shows, without its card.
    told: (name) =>
      f
        .in(group)
        .filter((m) => m.topic && m.topic === f.topic(name))
        .slice(1),
    state: (name) =>
      f.in(group).find((m) => m.topic && m.topic === f.topic(name))?.text,
    quiet: (m) => !!m.raw.disable_notification,
    async connect() {
      await f.write(group, person, "/projects@test_bot", { topic: 1 });
      await f.press(owner, f.last(owner), "Connect");
      await f.round(minute);
    },
    feed: async () => (await f.rpc("setup")).feed,
  });
  f.threads.thr_p = "proj_personal";
  f.info.thr_a = { statusChangedAt: Date.now() - hour, title: "Shop lead" };
  f.said.thr_a = "**The shop is open.** Next comes the cellar.";
  await before?.(f);
  if (connect) await f.connect();
  return f;
}

test("the owner connects a group, and every live project gets a topic", async (t) => {
  const f = await feedWorld(t, { connect: false });
  f.info.thr_p = { statusChangedAt: Date.now() };
  f.chats.get(group).people = 5;
  await f.write(group, person, "/projects@test_bot");
  const ask = f.last(owner);
  assert.match(ask.text, /state and the results of all projects in “Projects”/);
  assert.match(ask.text, /People in this group, with you and the bot: 5\./);
  assert.match(ask.text, /will see the names of your projects/);
  assert.deepEqual(ask.labels, ["Connect", "Cancel"]);
  // Nothing happens in the group before the owner agrees.
  await f.round(minute);
  assert.deepEqual(f.in(group), []);
  assert.equal(await f.feed(), undefined);

  await f.press(owner, ask, "Connect");
  assert.match(f.last(owner).text, /^Done\. The topics will appear/);
  const { names, pinned } = f.chats.get(group);
  // Blog has not worked within a week, and personal threads are no project.
  assert.deepEqual([...names.values()], ["Overview", "Shop"]);
  assert.match(f.state("Shop"), /^Shop\nNobody is working now\.\nLatest/);
  assert.match(
    f.state("Shop"),
    /: The shop is open\. Next comes the cellar\.$/,
  );
  const all = f.in(group).find((m) => m.topic === f.topic("Overview"));
  assert.match(all.text, /^⚪️ Shop · quiet since .+\nChecked: /);
  const [{ text }] = all.raw.rich_message.blocks;
  assert.equal(text[1].url, "https://t.me/c/1234/" + f.topic("Shop"));
  assert.deepEqual(
    pinned,
    f.in(group).map((m) => m.message),
  );
  assert.ok(f.in(group).every(f.quiet));
  const status = { title: "Projects", topics: 1, lost: false, requests: false };
  assert.deepEqual(await f.feed(), status);
  // The old buttons do nothing.
  await f.press(owner, ask, "Connect");
  assert.equal(
    f.toasts.at(-1),
    "This list is out of date. Send the command in the group again.",
  );
});

test("only the owner connects a group, and only one that is ready", async (t) => {
  const f = await feedWorld(t, { connect: false });
  const c = f.chats.get(group);
  const nothing = f.in(owner).length;
  assert.equal(await f.write(group, stranger, "/projects@test_bot"), true);
  assert.equal(await f.write(group, stranger, "/projects"), false);
  assert.equal(await f.write(group, person, "/projects@other_bot"), false);
  assert.equal(f.in(owner).length, nothing);
  await f.write(group, anonymous, "/projects@test_bot", {
    sender_chat: { id: group },
  });
  assert.match(f.last(group).text, /does not show who wrote it/);
  await f.write(owner, person, "/projects");
  assert.match(f.last(owner).text, /send \/projects@test_bot there/);
  await f.write(team, person, "/projects");
  assert.match(f.last(owner).text, /“Team” has no topics/);
  for (const right of ["can_manage_topics", "can_pin_messages"]) {
    c.rights = { ...c.rights, [right]: false };
    await f.write(group, person, "/projects");
    assert.match(f.last(owner).text, /I need two rights in “Projects”/);
    c.rights[right] = true;
  }
  await f.write(group, person, "/projects");
  const ask = f.last(owner);
  assert.equal(await f.press(owner, ask, "Connect", stranger), false);
  await f.press(owner, ask, "Cancel");
  assert.match(f.last(owner).text, /Nothing has changed/);
  await f.write(group, person, "/projects");
  const late = f.last(owner);
  await f.round(16 * minute);
  await f.press(owner, late, "Connect");
  assert.match(f.toasts.at(-1), /out of date/);
  assert.equal(await f.feed(), undefined);
});

test("the result of a main thread comes to the topic of its project", async (t) => {
  const f = await feedWorld(t);
  const key = "sk-" + "a".repeat(30);
  await f.finish(
    "thr_a",
    `**Four videos are ready.** See [the file](</home/me/a b.html>), [the map](wiki/a_(b).md "x") and [the page](https://example.com/a).

::inline-vis{source="thread-storage" file="a.html"}

Key ${key}. Made by @thread:thr_abc#msg=4.`,
  );
  await f.round(10_000);
  assert.deepEqual(f.told("Shop"), []);
  await f.round(30_000);
  const [m, ...others] = f.told("Shop");
  assert.deepEqual(others, []);
  assert.equal(
    m.text,
    "Shop lead\nFour videos are ready. See the file, the map and the page.\nKey […]. Made by a thread.",
  );
  assert.match(JSON.stringify(m.raw.rich_message), /"url":"https:\/\/example/);
  assert.equal(f.quiet(m), false);
  const [[button]] = m.raw.reply_markup.inline_keyboard;
  assert.equal(button.url, "https://demo.getbb.app/threads/thr_a");
  // Nothing is told twice, and the text does not stay on the machine.
  await f.round(minute);
  await f.round(minute);
  assert.equal(f.told("Shop").length, 1);
  const rows = f.bb.storage.database().prepare("SELECT * FROM news").all();
  assert.deepEqual(
    rows.map((r) => r.text),
    [null],
  );
  assert.match(f.state("Shop"), /: Four videos are ready\./);
});

test("helpers, hidden threads and personal threads tell nothing", async (t) => {
  const f = await feedWorld(t);
  Object.assign(f.threads, {
    thr_h: "proj_a",
    thr_s: "proj_a",
    thr_k: "proj_a",
  });
  f.info.thr_k = { parentThreadId: "thr_a" };
  f.info.thr_h = { visibility: "hidden" };
  f.info.thr_s = { originPluginId: "side-chat" };
  for (const id of ["thr_k", "thr_h", "thr_s", "thr_p"])
    await f.finish(id, "Done");
  const rows = f.bb.storage.database().prepare("SELECT * FROM news").all();
  assert.deepEqual(rows, []);
  await f.finish("thr_a", " \n");
  await f.finish("thr_a", null);
  await f.round(hour);
  await f.round(minute);
  assert.deepEqual(f.told("Shop"), []);
  assert.equal(f.topic("Blog"), undefined);
  assert.doesNotMatch(JSON.stringify(f.in(group)), /Done/);
});

test("a result that the owner has read in BB makes no sound", async (t) => {
  const f = await feedWorld(t);
  await f.finish("thr_a", "Read already");
  f.info.thr_a.lastReadAt = Date.now();
  await f.round(minute);
  await f.finish("thr_a", "Not read yet");
  f.info.thr_a.lastReadAt = Date.now() - minute;
  await f.round(minute);
  assert.deepEqual(f.told("Shop").map(f.quiet), [true, false]);
});

test("quiet hours are quiet here too", async (t) => {
  const hours = new Date().getUTCHours();
  const f = await feedWorld(t, {
    settings: { quietHours: hours + "-" + ((hours + 3) % 24) },
  });
  await f.finish("thr_a", "At night");
  await f.round(minute);
  assert.deepEqual(f.told("Shop").map(f.quiet), [true]);
});

test("a quiet project gets its topic with the first news", async (t) => {
  const f = await feedWorld(t);
  await f.round(minute);
  await f.finish("thr_b", "The first post");
  await f.round(minute);
  assert.match(f.state("Blog"), /^Blog\n/);
  assert.match(f.told("Blog")[0].text, /The first post/);
  await f.round(minute);
  assert.match(f.state("Overview"), /Blog · quiet since/);
  assert.equal((await f.feed()).topics, 2);
});

test("a long result is cut between two paragraphs", async (t) => {
  const f = await feedWorld(t);
  const part = (n) => `Part ${n}. ` + "word ".repeat(300);
  await f.finish("thr_a", [1, 2, 3, 4].map(part).join("\n\n"));
  await f.round(minute);
  const { text } = f.told("Shop")[0];
  assert.match(text, /Part 2\./);
  assert.doesNotMatch(text, /Part 3\./);
  assert.match(text, /The rest is in BB\.$/);
});

test("an error is told when BB has not repaired it itself", async (t) => {
  const f = await feedWorld(t);
  const fail = async (error) => {
    f.info.thr_a = {
      ...f.info.thr_a,
      status: "error",
      statusChangedAt: Date.now(),
    };
    await f.emit("thread.failed", "thr_a", { error });
  };
  await fail("Overloaded");
  await f.round(minute);
  assert.deepEqual(f.told("Shop"), []);
  f.info.thr_a.status = "active";
  await f.round(2 * minute);
  assert.deepEqual(f.told("Shop"), []);
  await fail("No access");
  await f.round(minute);
  await f.round(1.5 * minute);
  const [m] = f.told("Shop");
  assert.match(m.text, /The thread has stopped with an error\.\nNo access$/);
  await f.round(minute);
  assert.match(f.state("Shop"), /Stopped with an error: 1/);
  assert.match(f.state("Overview"), /^🔴 Shop · stopped with an error: 1/);
  // An old error is no news.
  await f.round(25 * hour);
  assert.match(f.state("Overview"), /^⚪️ Shop/);
});

test("the cards show who works and what waits for the owner", async (t) => {
  const f = await feedWorld(t);
  const messages = f.in(group).length;
  f.threads.thr_k = "proj_a";
  f.info.thr_k = { parentThreadId: "thr_a", status: "active" };
  f.info.thr_a.status = "active";
  await f.emit("thread.active", "thr_k");
  await f.round(minute);
  assert.match(f.state("Shop"), /^Shop\nWorking: 2\n/);
  assert.match(f.state("Overview"), /^🟢 Shop · working: 2/);

  // A card does not change more than once a minute.
  f.info.thr_k.hasPendingInteraction = true;
  await f.emit("interaction.pending", "thr_k");
  await f.round(10_000);
  assert.match(f.state("Shop"), /^Shop\nWorking: 2\n/);
  await f.round(minute);
  assert.match(f.state("Shop"), /^Shop\nWaiting for you: 1 · working: 2\n/);
  assert.match(f.state("Overview"), /^🟡 Shop · waiting for you: 1/);

  // A request in the queue counts too, until it is answered.
  f.request("OK-1", "thr_a");
  await f.tick();
  await f.round(minute);
  assert.match(f.state("Shop"), /Waiting for you: 2/);
  await f.press(owner, f.card(owner, "OK-1"), "Yes");
  await f.round(minute);
  assert.match(f.state("Shop"), /Waiting for you: 1/);
  // All of this without a single new message.
  assert.equal(f.in(group).length, messages);
});

test("the card shows the board of the project", async (t) => {
  const f = await feedWorld(t, {
    before(f) {
      const board = { id: "p9", prefix: "SH", name: "Shop" };
      f.boards.push({ ...board, linkedBbProjectId: "proj_a" });
      const put = (key, status) => {
        const more = { projectId: "p9", key, title: key, description: "" };
        f.tasks.set(key, { id: key, status, ...more });
      };
      for (let i = 0; i < 7; i++) put("SH-" + i, "todo");
      put("SH-8", "in_progress");
      put("SH-9", "done");
    },
  });
  assert.match(f.state("Shop"), /On the board: in progress 1, to do 7\./);
  f.flags.down = true;
  await f.round(6 * minute);
  assert.doesNotMatch(f.state("Shop"), /On the board/);
});

test("the overview tells when it was checked, also when nothing happens", async (t) => {
  const f = await feedWorld(t);
  const first = f.state("Overview");
  await f.round(5 * minute);
  assert.equal(f.state("Overview"), first);
  await f.round(11 * minute);
  assert.notEqual(f.state("Overview"), first);
});

test("a deleted topic stays away until the owner asks for it", async (t) => {
  const f = await feedWorld(t);
  const c = f.chats.get(group);
  const remove = (name) => {
    const id = f.topic(name);
    c.topics.delete(id);
    c.names.delete(id);
    for (const [n, m] of c.messages) if (m.topic === id) c.messages.delete(n);
  };
  remove("Shop");
  await f.finish("thr_a", "Nobody wants to know");
  await f.round(minute);
  await f.finish("thr_a", "Nor this");
  await f.round(6 * minute);
  assert.equal(f.topic("Shop"), undefined);
  assert.doesNotMatch(f.state("Overview"), /Shop/);
  assert.doesNotMatch(JSON.stringify(f.in(group)), /Nor this|Nobody wants/);
  assert.equal((await f.feed()).lost, false);
  // The choice outlives a restart.
  await f.restart();
  await f.round(6 * minute);
  assert.equal(f.topic("Shop"), undefined);
  await f.connect();
  await f.round(minute);
  assert.match(f.state("Shop"), /^Shop/);
  assert.match(f.state("Overview"), /Shop/);
  assert.equal([...c.names.values()].filter((n) => n === "Overview").length, 1);
});

test("a deleted card comes back and is pinned again", async (t) => {
  const f = await feedWorld(t);
  const c = f.chats.get(group);
  const card = f.in(group).find((m) => m.topic === f.topic("Shop")).message;
  c.messages.delete(card);
  f.info.thr_a.status = "active";
  await f.emit("thread.active", "thr_a");
  await f.round(minute);
  assert.match(f.state("Shop"), /Working: 1/);
  assert.equal(c.pinned.length, 3);
});

test("without the group the news waits, and requests come as before", async (t) => {
  const f = await feedWorld(t);
  const c = f.chats.get(group);
  c.kicked = true;
  await f.finish("thr_a", "Important");
  await f.round(minute);
  const notice = f.last(owner).text;
  assert.match(notice, /I cannot write to “Projects” any more/);
  assert.equal((await f.feed()).lost, true);
  const sent = f.calls.length;
  await f.round(minute);
  await f.round(minute);
  assert.equal(f.calls.length, sent);
  f.request("OK-1", "thr_a");
  await f.tick();
  assert.ok(f.card(owner, "OK-1"));
  await f.round(11 * minute);
  // The owner hears about it once.
  assert.equal(f.in(owner).filter((m) => m.text === notice).length, 1);
  c.kicked = false;
  await f.round(11 * minute);
  assert.match(f.told("Shop")[0].text, /Important/);
  assert.equal((await f.feed()).lost, false);
});

test("news without a confirmation is not sent for ever", async (t) => {
  const f = await feedWorld(t);
  f.flags.lostReceipt = true;
  await f.finish("thr_a", "Once more");
  for (let i = 0; i < 12; i++) await f.round(20 * minute);
  const copies = f.told("Shop").filter((m) => /Once more/.test(m.text));
  assert.equal(copies.length, 5);
  f.flags.lostReceipt = false;
  await f.round(20 * minute);
  await f.finish("thr_a", "And on");
  await f.round(minute);
  assert.match(f.told("Shop").at(-1).text, /And on/);
});

test("one text that Telegram refuses does not hold up the others", async (t) => {
  const f = await feedWorld(t);
  f.flags.dislikes = (body) => /poison/.test(JSON.stringify(body));
  await f.finish("thr_a", "poison");
  await f.round(1000);
  await f.finish("thr_a", "cure");
  await f.round(minute);
  assert.deepEqual(
    f.told("Shop").map((m) => m.text),
    ["Shop lead\ncure"],
  );
  // An address that Telegram does not like costs only the button.
  f.flags.dislikes = undefined;
  f.flags.noLinks = true;
  await f.finish("thr_a", "no button");
  await f.round(minute);
  assert.deepEqual(f.told("Shop").at(-1).labels, []);
});

test("what BB has said during a restart is told once", async (t) => {
  const f = await feedWorld(t);
  const names = () => [...f.chats.get(group).names.values()];
  Object.assign(f.threads, {
    ...{ thr_old: "proj_a", thr_k: "proj_a", thr_s: "proj_a" },
  });
  const ended = (id, text, at, more) => {
    f.said[id] = text;
    f.info[id] = { statusChangedAt: at, latestAttentionAt: at, ...more };
  };
  ended("thr_old", "Long ago", Date.now() - hour);
  // This one is known, but not sent yet.
  await f.finish("thr_a", "Before");
  await f.restart(async () => {
    const at = Date.now();
    ended("thr_b", "Meanwhile", at);
    ended("thr_k", "Helper", at, { parentThreadId: "thr_a" });
    ended("thr_s", "Aside", at, { originPluginId: "side-chat" });
    ended("thr_p", "Personal", at);
  });
  await f.round();
  await f.round(minute);
  await f.round(minute);
  const told = (name) => f.told(name).map((m) => m.text);
  assert.deepEqual(told("Shop"), ["Shop lead\nBefore"]);
  assert.deepEqual(told("Blog"), ["Thread thr_b\nMeanwhile"]);
  await f.restart();
  await f.round(minute);
  assert.equal(f.told("Blog").length, 1);
  assert.deepEqual(names(), ["Overview", "Shop", "Blog"]);
});

test("the group gets no more than fifteen calls a minute", async (t) => {
  const f = await feedWorld(t);
  await f.round(2 * minute);
  f.calls.length = 0;
  for (let i = 0; i < 20; i++) await f.finish("thr_a", "News " + i);
  await f.round(40_000);
  const sent = f.calls.filter((c) => Number(c.body.chat_id) === group);
  assert.equal(sent.length, 15);
  // The queue of requests does not wait for it.
  f.request("OK-1", "thr_a");
  await f.tick();
  assert.ok(f.card(owner, "OK-1"));
});

test("a disconnected group gets nothing and keeps what it has", async (t) => {
  const f = await feedWorld(t);
  await f.finish("thr_a", "Too late");
  const before = f.in(group);
  await f.rpc("stopFeed");
  await f.round(hour);
  assert.deepEqual(f.in(group), before);
  assert.equal(await f.feed(), undefined);
  await f.restart();
  await f.round(minute);
  assert.equal(await f.feed(), undefined);
  assert.deepEqual(f.in(group), before);
});

test("another group starts from the beginning", async (t) => {
  const f = await feedWorld(t);
  const c = f.chats.get(forum);
  Object.assign(c, { is_forum: true, rights: f.chats.get(group).rights });
  const before = f.in(group);
  await f.write(forum, person, "/projects");
  await f.press(owner, f.last(owner), "Connect");
  await f.round(minute);
  assert.deepEqual([...c.names.values()], ["Overview", "Shop"]);
  assert.deepEqual(f.in(group), before);
  assert.equal((await f.feed()).title, "Work");
});

test("without a group for all projects BB is not even asked", async (t) => {
  const f = await feedWorld(t, { connect: false });
  f.flags.noProjects = f.flags.noThreads = true;
  const sent = f.calls.length;
  await f.finish("thr_a", "Anything");
  await f.round(hour);
  assert.deepEqual(f.looked, []);
  assert.equal(f.calls.length, sent);
  const rows = f.bb.storage.database().prepare("SELECT * FROM news").all();
  assert.deepEqual(rows, []);
});

const fail = async (f, error, patch) => {
  const at = Date.now();
  f.info.thr_a = { ...f.info.thr_a, status: "error", statusChangedAt: at };
  Object.assign(f.info.thr_a, patch);
  await f.emit("thread.failed", "thr_a", { error });
};
const texts = (f, name) => f.told(name).map((m) => m.text);

test("a failure that repeats itself is told once", async (t) => {
  const f = await feedWorld(t);
  for (const pause of [1, 2, 4, 8]) {
    await fail(f, "Overloaded");
    await f.round(pause * minute);
    await f.round(1000);
  }
  await fail(f, "Overloaded");
  await f.round(3 * minute);
  await f.round(3 * minute);
  assert.equal(f.told("Shop").length, 1);
  // After a result the next failure is news again.
  await f.finish("thr_a", "Works again");
  await f.round(minute);
  await fail(f, "No access");
  await f.round(3 * minute);
  assert.match(texts(f, "Shop").at(-1), /No access/);
  assert.equal(f.told("Shop").length, 3);
});

test("a failure waits while BB is going to repeat the turn", async (t) => {
  const f = await feedWorld(t);
  await fail(f, "Overloaded", { queuedMessageCount: 1 });
  for (let i = 0; i < 9; i++) await f.round(3 * minute);
  assert.deepEqual(f.told("Shop"), []);
  f.info.thr_a.queuedMessageCount = 0;
  await f.round(3 * minute);
  assert.equal(f.told("Shop").length, 1);
});

for (const [what, flags] of [
  ["BB does not tell about it", { broken: ["proj_b"] }],
  ["Telegram does not like its name", { badNames: ["Blog"] }],
])
  test("one bad project does not stop the others: " + what, async (t) => {
    const f = await feedWorld(t);
    Object.assign(f.flags, flags);
    await f.finish("thr_b", "Stuck");
    await f.round(1000);
    await f.finish("thr_a", "Free");
    for (let i = 0; i < 4; i++) await f.round(2 * minute);
    assert.deepEqual(texts(f, "Shop"), ["Shop lead\nFree"]);
    assert.match(f.state("Overview"), /Shop/);
    for (let i = 0; i < 8; i++) await f.round(30 * minute);
    const rows = f.bb.storage.database().prepare("SELECT * FROM news").all();
    assert.ok(rows.every((row) => row.text === null));
    // And its next news comes when everything is fine again.
    f.flags.broken = f.flags.badNames = undefined;
    await f.finish("thr_b", "Well");
    await f.round(minute);
    assert.deepEqual(texts(f, "Blog"), ["Thread thr_b\nWell"]);
  });

test("a project without a readable last result gets its topic too", async (t) => {
  const f = await feedWorld(t, { before: (f) => (f.flags.noOutput = true) });
  assert.match(f.state("Shop"), /^Shop\nNobody is working now\.$/);
});

test("after a long absence only the latest news comes, without a sound", async (t) => {
  const f = await feedWorld(t);
  const c = f.chats.get(group);
  c.kicked = true;
  for (let day = 0; day < 5; day++) {
    await f.finish("thr_a", "Day " + day);
    await f.round(20 * hour);
  }
  await f.finish("thr_a", "This morning");
  await f.round(3 * hour);
  await f.finish("thr_a", "Just now");
  c.kicked = false;
  await f.round(11 * minute);
  assert.deepEqual(texts(f, "Shop"), [
    "Shop lead\nThis morning",
    "Shop lead\nJust now",
  ]);
  assert.deepEqual(f.told("Shop").map(f.quiet), [true, false]);
});

test("a topic that was deleted a moment ago comes back on command", async (t) => {
  const f = await feedWorld(t);
  const c = f.chats.get(group);
  for (const name of ["Shop", "Overview"]) {
    const id = f.topic(name);
    c.topics.delete(id);
    c.names.delete(id);
    for (const [n, m] of c.messages) if (m.topic === id) c.messages.delete(n);
  }
  await f.connect();
  await f.round(minute);
  await f.round(minute);
  assert.match(f.state("Shop"), /^Shop/);
  assert.match(f.state("Overview"), /Shop/);
  await f.finish("thr_a", "Here again");
  await f.round(minute);
  assert.deepEqual(texts(f, "Shop"), ["Shop lead\nHere again"]);
});

for (const [what, method, count] of [
  ["topics", "createForumTopic", (c) => c.names.size],
  ["cards", "sendRichMessage", (c) => c.messages.size],
])
  test(what + " without a confirmation do not multiply for ever", async (t) => {
    const f = await feedWorld(t, { before: (f) => (f.flags.lost = method) });
    for (let i = 0; i < 40; i++) await f.round(10 * minute);
    // At most five times the overview and the project.
    const made = count(f.chats.get(group));
    assert.ok(made <= 10, String(made));
    const notice = (m) => /did not confirm the topic “/.test(m.text);
    assert.equal(f.in(owner).filter(notice).length, 2);
    f.flags.lost = undefined;
    await f.connect();
    await f.round(minute);
    assert.match(f.in(group).at(-1).text, /Checked|Nobody/);
  });

test("an outage of an hour loses nothing", async (t) => {
  const f = await feedWorld(t);
  const c = f.chats.get(group);
  c.outage = 502;
  await f.finish("thr_a", "Patience");
  for (let i = 0; i < 12; i++) await f.round(5 * minute);
  c.outage = undefined;
  for (let i = 0; i < 6; i++) await f.round(10 * minute);
  assert.deepEqual(texts(f, "Shop"), ["Shop lead\nPatience"]);
});

test("a restart in the middle of a call does not repeat it", async (t) => {
  const f = await feedWorld(t);
  const interrupt = (method) => {
    f.flags.during = async (called) => {
      if (called !== method) return;
      f.flags.during = undefined;
      f.restarted = f.restart();
      await new Promise((done) => setTimeout(done, 20));
    };
  };
  await f.finish("thr_a", "Only once");
  interrupt("sendRichMessage");
  await f.round(minute);
  await f.restarted;
  for (let i = 0; i < 3; i++) await f.round(2 * minute);
  assert.deepEqual(texts(f, "Shop"), ["Shop lead\nOnly once"]);
  await f.finish("thr_b", "New");
  interrupt("createForumTopic");
  await f.round(minute);
  await f.restarted;
  for (let i = 0; i < 3; i++) await f.round(2 * minute);
  const names = [...f.chats.get(group).names.values()];
  assert.deepEqual(names, ["Overview", "Shop", "Blog"]);
  assert.deepEqual(texts(f, "Blog"), ["Thread thr_b\nNew"]);
});

test("nothing more is written after the group was disconnected", async (t) => {
  const f = await feedWorld(t);
  await f.finish("thr_b", "Too late");
  let after;
  f.flags.during = async (method) => {
    if (method !== "createForumTopic") return;
    f.flags.during = undefined;
    await f.rpc("stopFeed");
    after = f.in(group).length;
  };
  await f.round(minute);
  await f.round(minute);
  assert.equal(f.in(group).length, after);
});

test("the same group gets its old topics back after a break", async (t) => {
  const f = await feedWorld(t);
  const names = () => [...f.chats.get(group).names.values()];
  await f.rpc("stopFeed");
  await f.restart();
  await f.finish("thr_a", "Nobody listens");
  await f.round(minute);
  await f.connect();
  await f.finish("thr_a", "Hello again");
  await f.round(minute);
  assert.deepEqual(names(), ["Overview", "Shop"]);
  assert.deepEqual(texts(f, "Shop"), ["Shop lead\nHello again"]);
});

test("the bot is back only when the group answers", async (t) => {
  const f = await feedWorld(t);
  f.chats.get(group).kicked = true;
  await f.finish("thr_a", "Anybody?");
  for (let i = 0; i < 9; i++) {
    await f.round(11 * minute);
    assert.equal((await f.feed()).lost, true);
  }
  const notice = (m) => /I cannot write to/.test(m.text);
  assert.equal(f.in(owner).filter(notice).length, 1);
});

test("without an overview the loss of the group is told once too", async (t) => {
  const f = await feedWorld(t);
  const c = f.chats.get(group);
  const id = f.topic("Overview");
  c.topics.delete(id);
  for (const [n, m] of c.messages) if (m.topic === id) c.messages.delete(n);
  await f.round(20 * minute);
  c.kicked = true;
  f.info.thr_a.status = "active";
  await f.emit("thread.active", "thr_a");
  for (let i = 0; i < 40; i++) await f.round(minute);
  assert.equal((await f.feed()).lost, true);
  const notice = (m) => /I cannot write to/.test(m.text);
  assert.equal(f.in(owner).filter(notice).length, 1);
});

test("a short outage while the topics are made costs no topic", async (t) => {
  const f = await feedWorld(t, {
    before: (f) => (f.flags.lost = "createForumTopic"),
  });
  for (let i = 0; i < 12; i++) await f.round(minute);
  f.flags.lost = undefined;
  for (let i = 0; i < 4; i++) await f.round(20 * minute);
  assert.match(
    f
      .in(group)
      .map((m) => m.text)
      .join(),
    /Shop\nNobody/,
  );
  const notice = (m) => /did not confirm the topic “/.test(m.text);
  assert.equal(f.in(owner).filter(notice).length, 0);
});

test("a result of one long block is cut inside of it", async (t) => {
  const f = await feedWorld(t);
  const item = "- " + "word ".repeat(1000);
  for (const text of [
    "word ".repeat(2000),
    "```\n" + "x = 1\n".repeat(900) + "```",
    item,
  ]) {
    const count = f.told("Shop").length;
    await f.finish("thr_a", text);
    await f.round(minute);
    const [message, ...more] = f.told("Shop").slice(count);
    assert.equal(more.length, 0);
    assert.ok(message.text.length > 3000 && message.text.length < 3800);
    assert.match(message.text, /The rest is in BB/);
  }
});

test("a card that cannot be changed stays the only one", async (t) => {
  const f = await feedWorld(t);
  const count = f.in(group).length;
  f.flags.dislikes = (body) => !!body.message_id;
  for (const status of ["active", "idle", "active"]) {
    f.info.thr_a.status = status;
    await f.emit("thread.active", "thr_a");
    await f.round(2 * minute);
  }
  assert.equal(f.in(group).length, count);
  f.flags.dislikes = undefined;
  await f.round(6 * minute);
  f.info.thr_a.status = "idle";
  await f.emit("thread.active", "thr_a");
  await f.round(2 * minute);
  assert.match(f.state("Shop"), /Nobody is working/);
});

test("code stays as it is, and what only BB can show is left out", async (t) => {
  const f = await feedWorld(t);
  const code = "run[i](job);\n::before{x}\n@thread:thr_1";
  await f.finish(
    "thr_a",
    "Use `handlers[name](event)` from [`a.ts`](/home/me/a.ts).\n\n```js\n" +
      code +
      "\n```\n\n```inline-vis\n<b>chart</b>\n```\n\nDone.",
  );
  await f.round(minute);
  assert.equal(
    texts(f, "Shop")[0],
    "Shop lead\nUse handlers[name](event) from a.ts.\n" + code + "\nDone.",
  );
  await f.finish("thr_a", "```inline-vis\n<b>chart</b>\n```");
  await f.round(minute);
  assert.equal(texts(f, "Shop")[1], "Shop lead\nThe rest is in BB.");
  await f.finish("thr_a", "word ".repeat(3000));
  await f.round(minute);
  assert.ok(texts(f, "Shop")[2].length < 3600);
});

const withRequests = { settings: { requestsInTopics: true } };
const asked = (f, name) =>
  f
    .in(group)
    .filter(
      (m) => m.topic && m.topic === f.topic(name) && m.labels.includes("Yes"),
    );
const wipe = (f, name) => {
  const c = f.chats.get(group);
  const id = f.topic(name);
  c.topics.delete(id);
  c.names.delete(id);
  for (const [n, m] of c.messages) if (m.topic === id) c.messages.delete(n);
};

test("a request comes to the topic of its project, and only the owner answers", async (t) => {
  const f = await feedWorld(t, withRequests);
  const before = f.in(owner).length;
  f.request("OK-1");
  await f.tick();
  const [card] = asked(f, "Shop");
  assert.match(card.text, /^OK-1 /);
  assert.equal(f.in(owner).length, before);
  assert.equal((await f.feed()).requests, true);
  await f.press(group, card, "Yes", stranger);
  assert.equal(f.comments.filter((c) => c.kind === "user").length, 0);
  await f.press(group, card, "Yes");
  assert.equal(f.comments.filter((c) => c.kind === "user").length, 1);
  assert.equal(asked(f, "Shop").length, 0);
  f.request("OK-2");
  await f.tick();
  const words = { topic: f.topic("Shop"), to: asked(f, "Shop")[0].message };
  await f.write(group, person, "Only the small one", words);
  assert.equal(f.comments.at(-1).body, "Only the small one");
});

test("requests outside of projects share one topic", async (t) => {
  const f = await feedWorld(t, withRequests);
  const before = f.in(owner).length;
  for (const key of ["OK-1", "OK-2"]) {
    f.request(key, "thr_p");
    await f.tick();
    await f.round(6 * minute);
  }
  assert.equal(asked(f, "Outside of projects").length, 2);
  assert.equal(f.in(owner).length, before);
  const names = [...f.chats.get(group).names.values()];
  assert.deepEqual(names, ["Overview", "Shop", "Outside of projects"]);
  // It has no state of its own, and the overview does not tell about it.
  assert.doesNotMatch(f.state("Overview"), /Outside/);
  // The command brings a topic back only if it was gone at that time.
  await f.connect();
  f.request("OK-3", "thr_p");
  await f.tick();
  await f.round(6 * minute);
  assert.equal(asked(f, "Outside of projects").length, 3);
  wipe(f, "Outside of projects");
  f.request("OK-4", "thr_p");
  await f.tick();
  f.request("OK-5", "thr_p");
  await f.tick();
  assert.ok(f.card(owner, "OK-4") && f.card(owner, "OK-5"));
});

test("the first request of a quiet project makes its topic", async (t) => {
  const f = await feedWorld(t, withRequests);
  assert.equal(f.topic("Blog"), undefined);
  f.request("OK-1", "thr_b");
  await f.tick();
  await f.round(2 * minute);
  assert.match(f.state("Blog"), /^Blog/);
  assert.equal(asked(f, "Blog").length, 1);
  assert.equal(
    [...f.chats.get(group).names.values()].filter((n) => n === "Blog").length,
    1,
  );
});

test("a project with a chat of its own keeps it", async (t) => {
  const f = await feedWorld(t, withRequests);
  await f.write(forum, person, "/approvals@test_bot", { topic: 7 });
  const all = f.last(owner);
  if (all.labels.includes("All projects"))
    await f.press(owner, all, "All projects");
  await f.press(owner, f.last(owner), "Shop");
  f.request("OK-1");
  await f.tick();
  assert.equal(f.card(forum, "OK-1").topic, 7);
  assert.equal(asked(f, "Shop").length, 0);
});

test("a request for a deleted topic comes to the dialog until the owner wants it back", async (t) => {
  const f = await feedWorld(t, withRequests);
  f.request("OK-1", "thr_p");
  await f.tick();
  await f.press(group, asked(f, "Outside of projects")[0], "Yes");
  let n = 2;
  for (const [name, thread] of [
    ["Outside of projects", "thr_p"],
    ["Shop", "thr_a"],
  ]) {
    wipe(f, name);
    for (let i = 0; i < 2; i++) {
      const key = "OK-" + n++;
      f.request(key, thread);
      await f.tick();
      assert.ok(f.card(owner, key), key);
      await f.round(6 * minute);
    }
    assert.equal(f.topic(name), undefined);
    await f.connect();
    const key = "OK-" + n++;
    f.request(key, thread);
    await f.tick();
    assert.equal(f.card(owner, key), undefined);
    assert.equal(asked(f, name).length, 1);
    // It has come back once, not for ever.
    await f.round(6 * minute);
    wipe(f, name);
    const last = "OK-" + n++;
    f.request(last, thread);
    await f.tick();
    assert.ok(f.card(owner, last), last);
  }
});

test("a pause in the group does not send a request to the dialog", async (t) => {
  const f = await feedWorld(t, withRequests);
  f.request("OK-1");
  f.chats.get(group).pause = 1;
  const round = f.tick();
  await f.settle();
  f.chats.get(group).pause = undefined;
  await round;
  await f.until(() => asked(f, "Shop").length);
  assert.equal(f.card(owner, "OK-1"), undefined);
});

test("requests come to the dialog when the group is lost or disconnected", async (t) => {
  const f = await feedWorld(t, withRequests);
  f.chats.get(group).kicked = true;
  f.request("OK-1");
  await f.tick();
  assert.match(f.card(owner, "OK-1").text, /Projects · Shop/);
  await f.round(11 * minute);
  f.request("OK-2");
  await f.tick();
  assert.ok(f.card(owner, "OK-2"));
  f.chats.get(group).kicked = false;
  await f.round(11 * minute);
  f.request("OK-3");
  await f.tick();
  assert.equal(asked(f, "Shop").length, 1);
  await f.rpc("stopFeed");
  f.request("OK-4");
  await f.tick();
  assert.ok(f.card(owner, "OK-4"));
  // The card that is in the group already still takes the answer.
  await f.press(group, asked(f, "Shop")[0], "Yes");
  assert.equal(f.comments.at(-1).body, "Yes");
});

test("after a restart a request finds its topic at once", async (t) => {
  const f = await feedWorld(t, withRequests);
  f.request("OK-1");
  f.request("OK-2", "thr_p");
  await f.restart();
  await f.settle();
  assert.equal(asked(f, "Shop").length, 1);
  assert.equal(asked(f, "Outside of projects").length, 1);
  assert.equal(f.card(owner, "OK-1") ?? f.card(owner, "OK-2"), undefined);
});

test("requests stay in the dialog until the owner changes the setting", async (t) => {
  const f = await feedWorld(t);
  for (let n = 1; n <= 12; n++) f.request("OK-" + n);
  await f.tick();
  assert.equal(asked(f, "Shop").length, 0);
  assert.equal((await f.feed()).requests, false);
  const open = f.in(owner).filter((m) => m.labels.includes("Yes"));
  assert.equal(open.length, 10);
  await f.harness.behavior.setSettings({ requestsInTopics: true });
  await f.settle();
  // Those that have waited for a place come to the topic, the others stay.
  assert.equal(asked(f, "Shop").length, 2);
  assert.equal(f.in(owner).filter((m) => m.labels.includes("Yes")).length, 10);
  await f.press(owner, open[0], "Yes");
  assert.equal(f.comments.at(-1).body, "Yes");
});

const icon = (f, name) => f.chats.get(group).icons.get(f.topic(name));
test("every topic gets an icon of its own", async (t) => {
  const f = await feedWorld(t, withRequests);
  await f.finish("thr_b", "News");
  await f.round(minute);
  f.request("OK-1", "thr_p");
  await f.tick();
  assert.deepEqual(
    ["Overview", "Shop", "Blog", "Outside of projects"].map((x) => icon(f, x)),
    ["id-👀", "id-💡", "id-💎", "id-📁"],
  );
});

test("a command changes the icon, and it stays when the topic comes back", async (t) => {
  const f = await feedWorld(t);
  const cli = (...args) => f.harness.behavior.runCli(["icon", ...args], {});
  for (const emoji of ["💰", "💰", "⚡️"])
    assert.equal((await cli("shop", emoji)).exitCode, 0);
  assert.equal(icon(f, "Shop"), "id-⚡");
  assert.equal((await cli("Overview", "✈")).exitCode, 0);
  assert.equal(icon(f, "Overview"), "id-✈️");
  assert.match((await cli("Cellar", "💰")).stderr, /no topic with this name/);
  assert.match((await cli("Shop", "🧅")).stderr, /no such icon.* 👀 📁/);
  assert.equal(icon(f, "Shop"), "id-⚡");
  wipe(f, "Shop");
  await f.connect();
  await f.round(minute);
  await f.round(minute);
  assert.equal(icon(f, "Shop"), "id-⚡");
  await f.rpc("stopFeed");
  assert.match((await cli("Shop", "💰")).stderr, /No group/);
});

for (const flag of ["noIcons", "badIcons"])
  test("a topic is made without an icon too: " + flag, async (t) => {
    const f = await feedWorld(t, { before: (f) => (f.flags[flag] = true) });
    assert.match(f.state("Shop"), /^Shop/);
    assert.equal(icon(f, "Shop"), undefined);
  });

test("everything in Russian", async (t) => {
  const f = await feedWorld(t, {
    connect: false,
    settings: { language: "ru" },
  });
  await f.write(group, person, "/projects");
  assert.match(
    f.last(owner).text,
    /Участников в группе, считая вас и бота: 2\./,
  );
  await f.press(owner, f.last(owner), "Подключить");
  await f.round(minute);
  assert.match(f.state("Обзор"), /^⚪️ Shop · тихо с .+\nПроверено: /);
  assert.match(f.state("Shop"), /Сейчас никто не работает\.\nПоследний итог, /);
  const { stdout } = await f.harness.behavior.runCli(["status"]);
  assert.match(stdout, /\nВсе проекты → Projects · тем: 1\n$/);
});
