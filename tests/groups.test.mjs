import test from "node:test";
import assert from "node:assert/strict";
import { pluginWorld, write } from "./plugin-world.mjs";
import { owner } from "./tasks.mjs";
import {
  anonymous,
  forum,
  groupsWorld,
  person,
  stranger,
  team,
} from "./groups-world.mjs";

const keys = (f, id) =>
  f
    .in(id)
    .map((m) => /^(OK-\d+) /.exec(m.text)?.[1])
    .filter(Boolean);

test("the owner connects a project to a topic and sees who will read it", async (t) => {
  const f = await groupsWorld(t);
  await f.write(forum, person, "/approvals@test_bot", { topic: 7 });
  // The group does not see the other projects.
  assert.deepEqual(f.in(forum), []);
  const menu = f.last(owner);
  assert.match(menu.text, /Whose requests should come to “Work · Topic 7”\?/);
  assert.match(
    menu.text,
    /will see the text of the requests, their files, your answers and the address/,
  );
  assert.doesNotMatch(menu.text, /public/);
  // Nobody has asked for anything yet, so the list is complete.
  assert.deepEqual(menu.labels, ["Blog", "Shop", "Cancel"]);
  assert.ok(
    menu.raw.reply_markup.inline_keyboard
      .flat()
      .every((b) => Buffer.byteLength(b.callback_data) <= 64),
  );
  await f.press(owner, menu, "Shop");
  assert.match(f.last(forum).text, /requests of the project “Shop” will come/);
  assert.equal(f.last(forum).topic, 7);
  assert.match(f.last(owner).text, /“Shop” will come to “Work · Topic 7”/);
  assert.deepEqual(f.last(owner).labels, []);

  f.file(f.request("OK-1"), "post.md", "# Post");
  f.request("OK-2", "thr_b");
  f.request("OK-3", "thr_gone");
  f.request("OK-4", null);
  await f.tick();
  assert.deepEqual(keys(f, forum), ["OK-1"]);
  assert.deepEqual(keys(f, owner), ["OK-2", "OK-3", "OK-4"]);
  const card = f.card(forum, "OK-1");
  assert.equal(card.topic, 7);
  assert.deepEqual(card.labels, ["Yes", "No", "Open in BB"]);
  assert.doesNotMatch(card.text, /did not arrive/);
  assert.equal(f.last(forum).text, "post.md");
  assert.equal(f.last(forum).topic, 7);

  // A second project gets its own topic, and both survive a restart.
  await f.connect(forum, "Blog", 9);
  await f.restart();
  f.request("OK-5", "thr_b");
  await f.tick();
  assert.equal(f.card(forum, "OK-5").topic, 9);
  assert.match(
    (await f.harness.behavior.runCli(["status"], {})).stdout,
    /Shop → Work · Topic 7\nBlog → Work · Topic 9\n$/,
  );
});

test("the list begins with the projects that use the queue", async (t) => {
  const f = await groupsWorld(t);
  for (const name of ["Zoo", "Alpha", "Mill"])
    f.projects.push({ id: "proj_" + name, name });
  Object.assign(f.threads, { thr_z: "proj_Zoo", thr_p: "proj_personal" });
  const first = f.request("OK-1", "thr_b");
  f.say(first.id, "agent", "I do this now. Publish?").threadId = "thr_a";
  f.request("OK-2", "thr_p");
  f.request("OK-3", "thr_gone");
  await f.tick();
  await f.press(owner, f.card(owner, "OK-1"), "Yes");
  await new Promise((done) => setTimeout(done, 5));
  f.request("OK-4", "thr_z");
  await f.tick();
  await f.press(owner, f.card(owner, "OK-4"), "Yes");
  await f.write(forum, person, "/approvals");
  const menu = f.last(owner);
  assert.match(menu.text, /These projects have sent requests before/);
  // The latest first, by the thread that has asked last. Threads outside of a
  // project are no project.
  assert.deepEqual(menu.labels, ["Zoo", "Shop", "All projects", "Cancel"]);
  const press = () => f.press(owner, menu, "All projects");
  await press();
  await press();
  const all = f.last(owner);
  assert.equal(all.message, menu.message);
  assert.match(all.text, /Everybody in that group will see/);
  assert.doesNotMatch(all.text, /have sent requests/);
  const names = ["Alpha", "Blog", "Mill", "Shop", "Zoo"];
  assert.deepEqual(all.labels, [...names, "Cancel"]);
  // Every button means the project that is written on it.
  await f.press(owner, all, "Mill");
  const [room] = (await f.rpc("setup")).rooms;
  assert.deepEqual([room.project, room.name], ["proj_Mill", "Mill"]);
});

test("the list is complete when BB Tasks does not answer", async (t) => {
  const f = await groupsWorld(t);
  f.request("OK-1");
  await f.tick();
  f.flags.down = true;
  await f.write(forum, person, "/approvals");
  assert.deepEqual(f.last(owner).labels, ["Blog", "Shop", "Cancel"]);
});

test("an ordinary group works too, and a public one is called public", async (t) => {
  const f = await groupsWorld(t);
  f.chats.get(team).username = "everybody";
  // A reply in a group without topics has a thread, but no topic.
  await f.write(team, person, "/approvals", { message_thread_id: 3 });
  assert.match(f.last(owner).text, /to “Team”\?.*This group is public/s);
  await f.press(owner, f.last(owner), "Blog");
  f.request("OK-1", "thr_b");
  await f.tick();
  assert.equal(f.card(team, "OK-1").topic, undefined);
  await f.press(team, f.card(team, "OK-1"), "Yes");
  assert.deepEqual(f.heard, ["OK-1: Yes"]);
  assert.match(f.last(team).text, /→ Yes\s+The agent has got it/);

  // The project moves, it does not split.
  await f.write(forum, person, "/approvals");
  assert.deepEqual(f.last(owner).labels, [
    "Blog · already connected",
    "All projects",
    "Cancel",
  ]);
  await f.press(owner, f.last(owner), "Blog");
  const { rooms } = await f.rpc("setup");
  assert.deepEqual(rooms, [
    { project: "proj_b", name: "Blog", title: "Work", lost: false },
  ]);
});

test("without a connected project nothing is asked and nothing changes", async (t) => {
  const f = await groupsWorld(t);
  f.request("OK-1");
  await f.tick();
  await f.later();
  assert.deepEqual(keys(f, owner), ["OK-1"]);
  // BB is asked only whether the thread leads its project.
  assert.deepEqual([...new Set(f.looked)], ["thr_a"]);
  assert.deepEqual(
    f.calls.map((c) => c.method),
    ["getMe", "sendRichMessage"],
  );
  assert.deepEqual(Object.keys(JSON.parse(f.rows()[0].payload)).sort(), [
    "card",
    "look",
    "name",
    "task",
    "tries",
  ]);
});

test("cards that are already in the dialog stay there and work", async (t) => {
  const f = await groupsWorld(t);
  f.request("OK-1");
  f.request("OK-2");
  await f.tick();
  // What version 0.1.1 has left in the database.
  await f.restart((db) => {
    for (const { id, task, name, card, tries } of f.rows())
      db.prepare("UPDATE requests SET payload=? WHERE id=?").run(
        JSON.stringify({ task, name, tries, card }),
        id,
      );
  });
  await f.connect(forum, "Shop", 7);
  await f.later();
  await f.later();
  assert.deepEqual(keys(f, owner), ["OK-1", "OK-2"]);
  assert.deepEqual(keys(f, forum), []);
  await f.press(owner, f.card(owner, "OK-1"), "Yes");
  await f.write(owner, person, "No, later", {
    to: f.card(owner, "OK-2").message,
  });
  assert.deepEqual(f.heard, ["OK-1: Yes", "OK-2: No, later"]);
  f.request("OK-3");
  await f.tick();
  assert.deepEqual(keys(f, forum), ["OK-3"]);
});

test("in a group only the owner answers", async (t) => {
  const f = await groupsWorld(t, {
    transcribe: async () => ({ text: "Yes, go on" }),
  });
  await f.connect(forum, "Shop", 7);
  f.file(f.request("OK-1"), "post.md", "# Post");
  f.request("OK-2");
  f.request("OK-3");
  await f.tick();
  const card = f.card(forum, "OK-1");
  const file = f.in(forum).find((m) => m.text === "post.md");
  const voice = { file_id: "v", duration: 3 };
  const count = f.in(forum).length;

  assert.equal(await f.press(forum, card, "Yes", stranger), true);
  assert.equal(f.toasts.at(-1), "Only the owner of the bot can answer.");
  // Whoever shares the bot does not answer these messages either.
  const to = card.message;
  assert.equal(await f.write(forum, stranger, "Yes", { to }), true);
  assert.equal(await f.write(forum, stranger, "", { to, voice }), true);
  assert.equal(await f.write(forum, stranger, "Hi", { to: 1 }), false);
  assert.equal(f.in(forum).length, count);

  // An anonymous administrator may be the owner, but nobody can tell.
  const group = { sender_chat: { id: forum, type: "supergroup" } };
  for (const fields of [{ text: "Yes" }, { voice }])
    assert.equal(
      await f.write(forum, anonymous, "", { to, ...group, ...fields }),
      true,
    );
  // The ID of the owner next to a foreign signature proves nothing.
  await f.write(forum, person, "Yes", { to, ...group });
  assert.match(f.last(forum).text, /This answer was not sent: an anonymous/);
  await f.press(forum, card, "Yes", anonymous);
  assert.equal(f.toasts.at(-1), "Only the owner of the bot can answer.");
  await f.write(forum, person, "Yes", { to, forward_origin: {} });
  // A group that has never had this card.
  assert.equal(await f.press(team, card, "Yes"), false);
  assert.deepEqual(f.heard, []);
  assert.deepEqual(
    f.comments.filter((c) => c.kind === "user"),
    [],
  );

  await f.write(forum, person, "Yes, but shorter", { to: file.message });
  await f.write(forum, person, "", {
    to: f.card(forum, "OK-2").message,
    voice,
  });
  await f.press(forum, f.card(forum, "OK-3"), "No");
  assert.deepEqual(f.heard, [
    "OK-1: Yes, but shorter",
    "OK-2: Yes, go on",
    "OK-3: No",
  ]);
  // An answer that comes too late is explained in the same topic.
  await f.write(forum, person, "Wait", {
    to,
    topic: 7,
    reply_to_message: { message_id: to },
  });
  assert.match(f.last(forum).text, /your answer was not sent/);
  assert.equal(f.last(forum).topic, 7);
});

test("only the owner connects a chat", async (t) => {
  const f = await groupsWorld(t);
  const count = f.in(owner).length;
  assert.equal(await f.write(forum, stranger, "/approvals@test_bot"), true);
  // Without the name it may be meant for anybody.
  assert.equal(await f.write(forum, stranger, "/approvals"), false);
  assert.equal(
    await f.write(forum, anonymous, "/approvals", {
      sender_chat: { id: forum, type: "supergroup" },
    }),
    false,
  );
  assert.equal(await f.write(forum, person, "/approvals@other_bot"), false);
  assert.equal(await f.write(forum, person, "/approvals now"), false);
  assert.equal(
    await f.write(forum, person, "/approvals", { forward_origin: {} }),
    false,
  );
  assert.deepEqual(f.in(forum), []);
  assert.equal(f.in(owner).length, count);
  await f.write(forum, anonymous, "/approvals@test_bot", {
    topic: 7,
    sender_chat: { id: forum, type: "supergroup" },
  });
  assert.match(f.last(forum).text, /Turn off “Remain anonymous”/);
  assert.equal(f.last(forum).topic, 7);
  assert.equal(f.in(owner).length, count);

  await f.write(forum, person, "/approvals@Test_Bot", { topic: 7 });
  const menu = f.last(owner);
  assert.equal(await f.press(owner, menu, "Shop", stranger), false);
  assert.deepEqual((await f.rpc("setup")).rooms, []);
  await f.press(owner, menu, "Cancel");
  assert.match(f.last(owner).text, /Nothing has changed/);
  // The same menu works once.
  await f.press(owner, menu, "Shop");
  assert.match(f.toasts.at(-1), /This list is out of date/);
  assert.deepEqual((await f.rpc("setup")).rooms, []);

  await f.write(owner, person, "/approvals");
  assert.match(f.last(owner).text, /send \/approvals@test_bot there/);
  f.flags.noProjects = true;
  await f.write(forum, person, "/approvals");
  assert.match(f.last(owner).text, /BB Tasks does not answer/);
});

test("a chat where the bot cannot write is not connected", async (t) => {
  const f = await groupsWorld(t);
  f.chats.get(forum).closed.add(7);
  await f.connect(forum, "Shop", 7);
  assert.match(f.last(owner).text, /I cannot write to “Work · Topic 7”/);
  assert.deepEqual((await f.rpc("setup")).rooms, []);
  f.chats.get(forum).closed.clear();
  await f.connect(forum, "Shop", 7);
  assert.equal((await f.rpc("setup")).rooms.length, 1);
});

for (const [what, lose, restore] of [
  [
    "the bot is removed from the group",
    (c) => (c.kicked = true),
    (c) => (c.kicked = false),
  ],
  ["the topic is closed", (c) => c.closed.add(7), (c) => c.closed.delete(7)],
  ["the topic is deleted", (c) => c.topics.delete(7), (c) => c.topics.add(7)],
])
  test(what + ": a new request comes to the dialog at once", async (t) => {
    const f = await groupsWorld(t);
    await f.connect(forum, "Shop", 7);
    lose(f.chats.get(forum));
    f.file(f.request("OK-1"), "post.md", "# Post");
    await f.tick();
    assert.deepEqual(keys(f, forum), []);
    assert.deepEqual(keys(f, owner), ["OK-1"]);
    assert.match(
      f.card(owner, "OK-1").text,
      /here because its card in “Work · Topic 7” did not arrive/,
    );
    assert.equal(f.last(owner).text, "post.md");
    assert.match(
      (await f.harness.behavior.runCli(["status"], {})).stdout,
      /Shop → Work · Topic 7: Telegram did not accept the last card/,
    );
    await f.later();
    assert.deepEqual(keys(f, owner), ["OK-1"]);
    await f.press(owner, f.card(owner, "OK-1"), "Yes");
    assert.deepEqual(f.heard, ["OK-1: Yes"]);
    // The next request finds the repaired chat by itself.
    restore(f.chats.get(forum));
    f.request("OK-2");
    await f.tick();
    assert.deepEqual(keys(f, forum), ["OK-2"]);
    assert.equal((await f.rpc("setup")).rooms[0].lost, false);
  });

test("a card that vanishes with its topic comes to the dialog once", async (t) => {
  const f = await groupsWorld(t);
  await f.connect(forum, "Shop", 7);
  f.request("OK-1");
  await f.tick();
  await f.later();
  await f.later();
  // As long as the card is there, nobody notices the checks.
  assert.deepEqual(keys(f, forum), ["OK-1"]);
  assert.deepEqual(f.card(forum, "OK-1").labels, ["Yes", "No", "Open in BB"]);
  assert.deepEqual(keys(f, owner), []);
  f.chats.get(forum).topics.delete(7);
  f.chats.get(forum).messages.clear();
  await f.tick();
  assert.deepEqual(keys(f, owner), []);
  await f.later();
  assert.match(f.card(owner, "OK-1").text, /or has disappeared/);
  await f.later();
  assert.deepEqual(keys(f, owner), ["OK-1"]);
  await f.write(owner, person, "Yes, go", {
    to: f.card(owner, "OK-1").message,
  });
  assert.deepEqual(f.heard, ["OK-1: Yes, go"]);
});

test("a card that somebody deletes in a healthy group comes to the dialog", async (t) => {
  const f = await groupsWorld(t, { settings: { bbAddress: "" } });
  await f.connect(forum, "Shop", 7);
  f.request("OK-1");
  await f.tick();
  await f.later();
  assert.deepEqual(keys(f, owner), []);
  const { messages } = f.chats.get(forum);
  messages.delete(f.card(forum, "OK-1").message);
  await f.later();
  await f.later();
  assert.deepEqual(keys(f, owner), ["OK-1"]);
  assert.deepEqual(keys(f, forum), []);
  f.request("OK-2");
  await f.tick();
  assert.deepEqual(keys(f, forum), ["OK-2"]);
});

test("a card in a group that the bot has left works again with the bot", async (t) => {
  const f = await groupsWorld(t);
  await f.connect(forum, "Shop", 7);
  f.request("OK-1");
  await f.tick();
  f.chats.get(forum).kicked = true;
  await f.later();
  assert.deepEqual(keys(f, owner), ["OK-1"]);
  f.chats.get(forum).kicked = false;
  await f.press(forum, f.card(forum, "OK-1"), "No");
  assert.deepEqual(f.heard, ["OK-1: No"]);
  assert.match(f.last(forum).text, /→ No/);
  // The copy in the dialog has gone.
  assert.deepEqual(keys(f, owner), []);
});

test("a group that becomes a supergroup keeps its project", async (t) => {
  const f = await groupsWorld(t);
  await f.connect(team, "Shop");
  f.request("OK-1");
  await f.tick();
  const old = f.card(team, "OK-1");
  const upgrade = (from, to) => {
    f.chat(to, { title: "Team" });
    f.chats.get(from).moved = to;
  };
  upgrade(team, -1003);
  f.request("OK-2");
  await f.tick();
  assert.deepEqual(keys(f, -1003), ["OK-2"]);
  // The open card follows at the next check, and its first copy still works.
  await f.later();
  assert.deepEqual(keys(f, -1003), ["OK-2", "OK-1"]);
  assert.deepEqual(keys(f, owner), []);
  // From now on the old ID is not needed.
  const before = f.calls.length;
  f.request("OK-4");
  await f.tick();
  assert.ok(f.calls.slice(before).every((c) => c.body.chat_id !== team));
  await f.press(team, old, "Yes");
  await f.press(-1003, f.card(-1003, "OK-2"), "Yes");
  assert.deepEqual(f.heard, ["OK-1: Yes", "OK-2: Yes"]);
  assert.deepEqual((await f.rpc("setup")).rooms, [
    { project: "proj_a", name: "Shop", title: "Team", lost: false },
  ]);
  // The same between the command and the choice.
  f.chat(-5, { title: "New", type: "group" });
  await f.write(-5, person, "/approvals");
  upgrade(-5, -1006);
  await f.press(owner, f.last(owner), "All projects");
  await f.press(owner, f.last(owner), "Blog");
  f.request("OK-3", "thr_b");
  await f.tick();
  assert.deepEqual(keys(f, -1006), ["OK-3"]);
});

test("an answer during a check of the card counts and ends the request", async (t) => {
  for (const lose of [
    (c) => (c.kicked = true),
    (c, f) => (c.moved = f.chat(-1003, { title: "Team" }).id),
  ]) {
    const f = await groupsWorld(t);
    await f.connect(team, "Shop");
    f.request("OK-1");
    await f.tick();
    const card = f.card(team, "OK-1");
    f.flags.during = async (method) => {
      if (method !== "editMessageReplyMarkup") return;
      f.flags.during = undefined;
      lose(f.chats.get(team), f);
      await f.press(team, card, "Yes");
    };
    await f.later();
    await f.later();
    assert.deepEqual(f.heard, ["OK-1: Yes"]);
    assert.deepEqual(f.rows()[0].state, "closed");
    // The card in the group cannot show it any more.
    assert.match(f.last(owner).text, /^OK-1 .*→ Yes\s+The agent has got it/s);
    assert.deepEqual(f.last(owner).labels, []);
    assert.deepEqual(keys(f, owner), ["OK-1"]);
  }
});

test("a request with agents of two projects stays in the dialog", async (t) => {
  const f = await groupsWorld(t);
  await f.connect(forum, "Shop", 7);
  await f.connect(team, "Blog");
  f.threads.thr_c = "proj_a";
  const agent = (task, threadId, body) =>
    Object.assign(f.say(task.id, "agent", body), { threadId });
  const one = f.request("OK-1");
  await f.tick();
  assert.deepEqual(keys(f, forum), ["OK-1"]);
  // Another thread of the same project may ask again.
  agent(one, "thr_c", "I have checked the numbers. Publish?");
  await f.tick();
  await f.tick();
  assert.equal(f.in(forum).filter((m) => m.labels.includes("Yes")).length, 1);
  assert.match(f.last(forum).text, /I have checked the numbers/);
  // A thread of another project does not take the request to its own group.
  agent(one, "thr_b", "The blog agrees. Publish?");
  await f.tick();
  await f.tick();
  assert.deepEqual(keys(f, team), []);
  assert.match(f.card(owner, "OK-1").text, /The blog agrees/);
  await f.press(owner, f.card(owner, "OK-1"), "Yes");
  assert.deepEqual(f.heard, ["OK-1: Yes"]);
});

test("a vanished card does not queue behind ten others", async (t) => {
  const f = await groupsWorld(t);
  await f.connect(forum, "Shop", 7);
  for (let n = 1; n <= 10; n++) f.request("OK-" + n, "thr_b");
  f.request("OK-50");
  await f.tick();
  assert.equal(keys(f, owner).length, 10);
  f.chats.get(forum).topics.delete(7);
  f.chats.get(forum).messages.clear();
  await f.later();
  assert.ok(f.card(owner, "OK-50"));
  // New requests for the dead topic wait for their turn in the dialog.
  for (let n = 51; n <= 75; n++) f.request("OK-" + n);
  for (let i = 0; i < 4; i++) await f.tick();
  assert.equal(keys(f, owner).length, 11);
  assert.equal((await f.rpc("setup")).unsent, 0);
  // One question to the dead topic in a round, not one for every request.
  const before = f.calls.length;
  await f.tick();
  assert.ok(f.calls.length - before <= 3);
  await f.press(owner, f.card(owner, "OK-1"), "Yes");
  await f.press(owner, f.card(owner, "OK-2"), "Yes");
  await f.tick();
  assert.equal(f.in(owner).filter((m) => m.labels.includes("Yes")).length, 10);
  // And all of them go to the topic once it is back.
  f.chats.get(forum).topics.add(7);
  await f.tick();
  assert.equal(keys(f, forum).length, 10);
});

test("what the owner has to know comes to the dialog when the group is shut", async (t) => {
  const f = await groupsWorld(t, { transcribe: async () => ({ text: "" }) });
  await f.connect(forum, "Shop", 7);
  f.request("OK-1");
  await f.tick();
  const card = f.card(forum, "OK-1");
  f.chats.get(forum).closed.add(7);
  f.flags.before = async (method) => {
    if (method === "createComment") throw Error("BB is down");
  };
  await f.press(forum, card, "Yes");
  assert.match(f.last(owner).text, /^OK-1 .*BB did not accept the answer/s);
  const voice = { file_id: "v", duration: 3 };
  await f.write(forum, person, "", {
    to: card.message,
    topic: 7,
    voice,
    reply_to_message: f.quoted(forum, card.message),
  });
  assert.match(f.last(owner).text, /^OK-1 .*Could not make out the recording/s);
  f.flags.before = undefined;
  await f.press(forum, card, "Yes");
  assert.deepEqual(f.heard, ["OK-1: Yes"]);
});

test("a file that misses its card is reported and holds up nobody", async (t) => {
  const f = await groupsWorld(t);
  await f.connect(forum, "Shop", 7);
  f.file(f.request("OK-1"), "post.md", "# Post");
  f.request("OK-2", "thr_b");
  f.flags.during = async (method) => {
    if (method === "sendDocument") f.chats.get(forum).closed.add(7);
  };
  await f.tick();
  assert.match(f.in(owner).at(-2).text, /^OK-1 .*Could not attach: post\.md/s);
  assert.ok(f.card(owner, "OK-2"));
  assert.equal((await f.rpc("setup")).trouble, undefined);
});

test("the owner's words under an older copy in the group count", async (t) => {
  const f = await groupsWorld(t);
  const { chats } = f;
  await f.connect(forum, "Shop", 7);
  f.request("OK-1");
  await f.tick();
  chats.get(forum).kicked = true;
  await f.later();
  chats.get(forum).kicked = false;
  const old = f.card(forum, "OK-1").message;
  // A card that somebody else has made with the same buttons is not a card.
  const forged = f.quoted(forum, old, { id: 999, is_bot: true });
  assert.equal(
    await f.write(forum, person, "Yes", { reply_to_message: forged }),
    false,
  );
  assert.equal(await f.write(forum, stranger, "Yes", { to: old }), true);
  assert.deepEqual(f.heard, []);
  await f.write(forum, person, "No, stop", { to: old });
  assert.deepEqual(f.heard, ["OK-1: No, stop"]);
  assert.match(f.in(forum).find((m) => m.message === old).text, /→ No, stop/);
  assert.deepEqual(keys(f, owner), []);
  // Under a closed card other people's words belong to the other plugin.
  assert.equal(await f.write(forum, stranger, "Why?", { to: old }), false);

  // The same for a copy that Telegram has not confirmed.
  f.request("OK-2");
  f.flags.lostReceipt = true;
  await f.tick();
  f.flags.lostReceipt = false;
  assert.deepEqual(f.rows()[1].state, "wait");
  await f.write(forum, person, "Yes, go", {
    to: f.card(forum, "OK-2").message,
  });
  assert.deepEqual(f.heard, ["OK-1: No, stop", "OK-2: Yes, go"]);
});

test("numbers of files from the dialog mean nothing in the group", async (t) => {
  const f = await groupsWorld(t);
  await f.connect(forum, "Shop", 7);
  f.file(f.request("OK-1"), "post.md", "# Post");
  await f.tick();
  f.chats.get(forum).kicked = true;
  await f.later();
  f.chats.get(forum).kicked = false;
  const [file] = f.rows()[0].files;
  assert.equal(f.last(owner).message, file);
  let down = true;
  f.flags.before = async (method) => {
    if (down && method === "createComment") throw Error("BB is down");
  };
  await f.press(forum, f.card(forum, "OK-1"), "Yes");
  down = false;
  // Somebody's message in the group has the same number by chance.
  const words = { reply_to_message: { message_id: file, from: stranger } };
  assert.equal(await f.write(forum, person, "Yes, at five", words), false);
  assert.deepEqual(f.heard, []);
});

test("a group that is disconnected during a pause gets no card", async (t) => {
  const f = await groupsWorld(t);
  await f.connect(forum, "Shop", 7);
  f.request("OK-1");
  f.chats.get(forum).pause = 1;
  const round = f.tick();
  await f.settle();
  await f.rpc("disconnect", { project: "proj_a" });
  f.chats.get(forum).pause = undefined;
  await round;
  await f.later();
  assert.deepEqual(keys(f, forum), []);
  assert.deepEqual(keys(f, owner), ["OK-1"]);
});

test("an outage of Telegram does not move cards between chats", async (t) => {
  const f = await groupsWorld(t);
  await f.connect(forum, "Shop", 7);
  f.request("OK-1");
  await f.tick();
  // Only the group does not answer, or asks for a pause.
  f.request("OK-2");
  for (const code of [502, 429]) {
    f.chats.get(forum).outage = code;
    await f.later();
    assert.deepEqual(keys(f, owner), []);
  }
  f.chats.get(forum).outage = undefined;
  await f.later();
  assert.deepEqual(keys(f, forum), ["OK-1", "OK-2"]);
  assert.deepEqual(keys(f, owner), []);
  assert.equal((await f.rpc("setup")).rooms[0].lost, false);
  // A button that Telegram dislikes is no reason to give up a card either.
  f.flags.noLinks = true;
  await f.later();
  assert.deepEqual(keys(f, owner), []);
  assert.deepEqual(keys(f, forum), ["OK-1", "OK-2"]);
});

test("equal message numbers in two chats are two messages", async (t) => {
  const f = await groupsWorld(t);
  await f.connect(forum, "Shop", 7);
  f.chats.get(owner).next = 50;
  f.chats.get(forum).next = 50;
  f.request("OK-1");
  f.request("OK-2", "thr_b");
  await f.tick();
  assert.equal(f.card(forum, "OK-1").message, 50);
  assert.equal(f.card(owner, "OK-2").message, 50);
  await f.write(forum, person, "In the group", { to: 50 });
  await f.write(owner, person, "In the dialog", { to: 50 });
  assert.deepEqual(f.heard, ["OK-1: In the group", "OK-2: In the dialog"]);
});

test("ten cards in the dialog do not hold up a project in its chat", async (t) => {
  const f = await groupsWorld(t);
  for (let n = 1; n <= 11; n++) f.request("OK-" + n, "thr_b");
  await f.tick();
  await f.connect(forum, "Shop", 7);
  for (let n = 21; n <= 32; n++) f.request("OK-" + n);
  await f.tick();
  await f.tick();
  assert.equal(keys(f, owner).length, 10);
  assert.equal(keys(f, forum).length, 10);
});

test("a disconnected project returns to the dialog", async (t) => {
  const f = await groupsWorld(t);
  await f.connect(forum, "Shop", 7);
  f.request("OK-1");
  await f.tick();
  await f.rpc("disconnect", { project: "proj_a" });
  f.request("OK-2");
  await f.tick();
  assert.deepEqual(keys(f, owner), ["OK-2"]);
  assert.doesNotMatch(f.card(owner, "OK-2").text, /did not arrive/);
  await f.press(forum, f.card(forum, "OK-1"), "Yes");
  assert.deepEqual(f.heard, ["OK-1: Yes"]);
});

test("another owner inherits no chats", async (t) => {
  const f = await groupsWorld(t);
  await f.connect(forum, "Shop", 7);
  await f.rpc("release");
  await f.until(async () => (await f.rpc("setup")).state === "pairing");
  f.chat(stranger.id, { type: "private", next: 1 });
  const { url } = await f.rpc("invite", { zone: "UTC", address: "" });
  await f.write(stranger.id, stranger, "/start " + url.split("=").at(-1));
  await f.ready();
  assert.deepEqual((await f.rpc("setup")).rooms, []);
  f.request("OK-1");
  await f.tick();
  assert.deepEqual(keys(f, forum), []);
  assert.deepEqual(keys(f, stranger.id), ["OK-1"]);
});

test("the group speaks the language of the bot", async (t) => {
  const f = await groupsWorld(t, { settings: { language: "ru" } });
  await f.write(forum, person, "/approvals", { topic: 7 });
  assert.match(f.last(owner).text, /Все участники этой группы увидят/);
  await f.press(owner, f.last(owner), "Shop");
  assert.match(f.last(forum).text, /Сюда будут приходить согласования проекта/);
  f.request("OK-1");
  await f.tick();
  await f.press(forum, f.card(forum, "OK-1"), "Да", stranger);
  assert.equal(f.toasts.at(-1), "Отвечать может только владелец бота.");
});

test("a bot of its own works in a group and keeps silent about the rest", async (t) => {
  const f = await pluginWorld(t);
  f.harness.sdk.stub("projects.list", async () => [
    { id: "proj_a", name: "Shop" },
  ]);
  f.harness.sdk.stub("threads.get", async () => ({ projectId: "proj_a" }));
  await f.ready();
  const chat = { id: forum, type: "supergroup", title: "Work" };
  f.push(
    write(20, person, "Hello everybody", { chat }),
    write(21, stranger, "Hello", { chat }),
    write(22, person, "/approvals@test_bot", { chat }),
  );
  await f.until(() => f.calls.length);
  const menu = f.calls[0];
  assert.equal(menu.body.chat_id, owner);
  const [[shop]] = menu.body.reply_markup.inline_keyboard;
  f.push({
    update_id: 23,
    callback_query: {
      ...{ id: "q", from: person, data: shop.callback_data },
      message: {
        message_id: menu.message,
        chat: { id: owner, type: "private" },
      },
    },
  });
  await f.until(async () => (await f.rpc("setup")).rooms.length);
  f.ask("OK-1");
  await f.restart();
  await f.until(() => f.said().at(-1).startsWith("OK-1"));
  assert.equal(f.calls.at(-1).body.chat_id, forum);
  f.push(
    write(30, person, "Yes, go", {
      chat,
      reply_to_message: { message_id: f.calls.at(-1).message },
    }),
  );
  await f.until(() => f.heard.length);
  assert.deepEqual(f.heard, ["OK-1: Yes, go"]);
  assert.ok(f.said().every((text) => !/Reply to the card/.test(text)));
});
