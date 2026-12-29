import test from "node:test";
import assert from "node:assert/strict";
import { mp4 } from "./tasks.mjs";
import { owner, world } from "./world.mjs";

const minute = 60_000;
test("a request comes with its context, and a button answers the agent once", async (t) => {
  const f = world(t);
  f.ask("OK-7");
  await f.tick();
  const card = f.card();
  assert.match(card.text, /^OK-7 · Post to the channel/);
  assert.match(card.text, /Publish.*May I publish it\?/s);
  assert.deepEqual(card.labels, ["Yes", "No", "Open in BB"]);
  assert.equal(
    card.data[2],
    "https://demo.getbb.app/plugins/tasks/tasks/task/OK-7",
  );
  assert.ok(card.data.slice(0, 2).every((d) => Buffer.byteLength(d) <= 64));
  assert.equal(card.raw.rich_message.skip_entity_detection, true);
  const old = f.press("No");
  assert.equal(await f.click("Yes"), undefined);
  assert.deepEqual(f.heard, ["OK-7: Yes"]);
  // The rule for agents counts only a comment of the owner after the request.
  const last = f.comments.at(-1);
  assert.deepEqual([last.kind, last.body], ["user", "Yes"]);
  assert.match(
    f.card().text,
    /^OK-7 · Post to the channel\s+→ Yes\s+The agent has got it\.$/,
  );
  assert.deepEqual(f.card().labels, ["Open in BB"]);
  assert.match(await f.click(old), /is closed/);
  await f.tick();
  assert.equal(f.heard.length, 1);
  assert.equal(f.sent("sendRichMessage").length, 1);
  assert.deepEqual(f.states(), ["closed"]);
});

test("the owner's own words reach the agent unchanged", async (t) => {
  const f = world(t);
  f.ask("OK-7");
  await f.tick();
  await f.write("  Yes, but drop the second paragraph ");
  assert.deepEqual(f.heard, ["OK-7: Yes, but drop the second paragraph"]);
  assert.match(f.card().text, /→ Yes, but drop the second paragraph/);
  // The database keeps neither the request nor the answer.
  assert.doesNotMatch(f.rows()[0].payload, /paragraph|Publish|publish/);
  await f.write("No, stop");
  assert.equal(f.heard.length, 1);
  assert.match(f.said(), /closed, so your answer was not sent/);
  assert.equal(
    f.sent("sendRichMessage").at(-1).body.reply_parameters.message_id,
    900,
  );
});

test("only requests that wait for the owner are shown", async (t) => {
  const f = world(t);
  f.ask("OK-1", { status: "in_progress" });
  f.ask("OK-2", { status: "done" });
  const answered = f.ask("OK-3");
  f.say(answered.id, "user", "Yes");
  const silent = f.ask("OK-4");
  f.comments.splice(
    f.comments.findIndex((c) => c.taskId === silent.id),
    1,
  );
  await f.tick();
  assert.deepEqual(f.calls, []);
  // The agent has replied to the owner and waits again.
  f.say(answered.id, "agent", "Fixed. Publish now?");
  await f.tick();
  assert.match(f.card().text, /OK-3.*Publish now/s);
  assert.equal(f.sent("sendRichMessage").length, 1);
});

test("the setting selects a whole queue, one task or nothing", async (t) => {
  const f = world(t);
  f.flags.queue = "";
  f.ask("OK-1");
  f.ask("OK-2");
  await f.tick();
  assert.deepEqual(f.approvals.status(), {
    trouble: undefined,
    open: 0,
    unsent: 0,
  });
  assert.deepEqual(f.calls, []);
  f.flags.queue = "OK-2";
  await f.tick();
  assert.equal(f.cards().length, 1);
  assert.match(f.card().text, /^OK-2/);
  // A card that is already open still works after the switch is off.
  f.flags.queue = "";
  await f.tick();
  await f.click("Yes");
  assert.deepEqual(f.heard, ["OK-2: Yes"]);
  f.flags.queue = "OK";
  await f.tick();
  assert.match(f.card().text, /^OK-1/);
  assert.equal(f.approvals.status().open, 1);
  f.flags.queue = "NONE";
  await f.tick();
  assert.equal(f.approvals.status().trouble, "noQueue");
  assert.equal(f.logs.length, 1);
});

test("an answer in BB closes the card", async (t) => {
  const f = world(t);
  const one = f.ask("OK-1");
  const two = f.ask("OK-2");
  await f.tick();
  f.say(one.id, "user", "No");
  two.status = "canceled";
  // A press on a card that is out of date by now changes nothing.
  await f.click("Yes");
  assert.match(f.card().text, /Not sent: Yes.*Already answered in BB/s);
  await f.tick();
  assert.match(f.card(0).text, /Already answered in BB, or withdrawn/);
  assert.deepEqual(f.card(0).labels, ["Open in BB"]);
  assert.deepEqual(f.heard, []);
  assert.deepEqual(f.states(), ["closed", "closed"]);
});

test("the owner approves only what the card shows", async (t) => {
  const f = world(t);
  const task = f.ask("OK-1");
  for (const change of [
    () => (task.description = "Publish another post."),
    () => (task.title = "Delete the channel"),
    () => f.say(task.id, "agent", "I will also delete the old ones. Go on?"),
    () => f.file(task, "new.md", "# New text"),
  ]) {
    await f.tick();
    change();
    await f.click("Yes");
    assert.match(
      f.card().text,
      /Not sent: Yes.*The agent has changed the request/s,
    );
    assert.deepEqual(f.heard, []);
  }
  await f.tick();
  assert.match(f.card().text, /Delete the channel.*another post.*Go on\?/s);
  await f.click("Yes");
  assert.deepEqual(f.heard, ["OK-1: Yes"]);
});

test("a withdrawn request may come back unchanged", async (t) => {
  const f = world(t);
  const task = f.ask("OK-1");
  await f.tick();
  task.status = "in_progress";
  await f.tick();
  assert.deepEqual(f.states(), ["closed"]);
  task.status = "in_review";
  await f.tick();
  assert.equal(f.sent("sendRichMessage").length, 2);
  await f.click("No");
  assert.deepEqual(f.heard, ["OK-1: No"]);
});

test("strangers, other messages and commands do not answer", async (t) => {
  const f = world(t);
  f.ask("OK-1");
  await f.tick();
  const good = f.press("Yes");
  const chat = { id: owner, type: "private" };
  for (const patch of [
    { from: { id: 7 } },
    { message: { ...good.message, chat: { id: 7, type: "private" } } },
    { data: good.data.replace(/.$/, (x) => (x === "0" ? "1" : "0")) },
  ])
    assert.match(await f.click({ ...good, ...patch }), /is closed/);
  for (const patch of [
    { data: good.data.replace("gl:", "ot:") },
    { data: good.data.replace("yes", "all") },
    { message: { ...good.message, chat: { id: -5, type: "group" } } },
  ])
    assert.equal(f.approvals.click({ ...good, ...patch }), undefined);
  for (const patch of [
    { from: { id: 7, is_bot: false } },
    { from: { id: owner, is_bot: true } },
    { chat: { ...chat, type: "group" } },
    { text: "/new" },
    { text: undefined },
    { forward_origin: { type: "user" } },
    { reply_to_message: undefined },
    { reply_to_message: { message_id: 5 } },
  ])
    assert.equal(f.approvals.reply(f.words("Yes", patch)), undefined);
  await f.write("x".repeat(4001));
  assert.match(f.said(), /longer than 4000/);
  assert.deepEqual(f.heard, []);
  assert.deepEqual(f.states(), ["shown"]);
});

test("the files of a request follow its card", async (t) => {
  const f = world(t);
  const task = f.ask("OK-1");
  f.file(task, "post.md", "# Post");
  f.file(task, "build.zip", "PK");
  f.file(task, "gone.txt", "x");
  f.bytes.delete(f.files.at(-1).id);
  const [question] = f.comments;
  f.file(task, "note.txt", "A note", { taskId: null, commentId: question.id });
  await f.tick();
  const { message, text } = f.card();
  assert.match(text, /Files below: post\.md, build\.zip, gone\.txt, note\.txt/);
  const documents = f.sent("sendDocument");
  assert.deepEqual(
    documents.map((c) => c.body.file.name),
    ["post.md", "build.zip", "note.txt"],
  );
  for (const { body } of documents) {
    assert.equal(body.reply_parameters.message_id, message);
    assert.equal(body.disable_notification, true);
  }
  assert.match(f.said(), /Could not attach: gone\.txt/);
  await f.tick();
  assert.equal(f.sent("sendDocument").length, 3);
  // A reply to the file is a reply to the request.
  await f.write("Drop the second paragraph", {
    reply_to_message: { message_id: message + 1 },
  });
  assert.deepEqual(f.heard, ["OK-1: Drop the second paragraph"]);
});

test("a video is shown, and one that Telegram refuses comes as a file", async (t) => {
  const f = world(t);
  f.file(f.ask("OK-1"), "a.mp4", mp4());
  await f.tick();
  const [{ body }] = f.sent("sendVideo");
  assert.deepEqual([body.width, body.height, body.duration], [1080, 1920, 19]);
  assert.equal(body.reply_parameters.message_id, f.card().message);
  assert.equal(f.sent("sendDocument").length, 0);
  await f.write("The second one", {
    reply_to_message: { message_id: f.card().message + 1 },
  });
  assert.deepEqual(f.heard, ["OK-1: The second one"]);

  f.flags.dislikes = (body) => body.supports_streaming !== undefined;
  f.file(f.ask("OK-2"), "b.mp4", mp4());
  await f.tick();
  assert.equal(f.sent("sendVideo").length, 2);
  const [refused] = f.sent("sendDocument");
  assert.deepEqual(Object.keys(refused.body).sort(), [
    "chat_id",
    "disable_notification",
    "file",
    "reply_parameters",
  ]);
  assert.doesNotMatch(f.said(), /Could not attach/);
});

test("a long text says that it is cut, and secrets are hidden", async (t) => {
  const f = world(t);
  const key = "sk-" + "a".repeat(40);
  f.flags.address = undefined;
  f.ask("OK-1", { title: "Key " + key, description: "Text ".repeat(3000) });
  f.ask("OK-2", { title: "Empty", description: "" });
  f.ask("OK-3", { description: "The key is " + key });
  f.say("t-OK-3", "agent", "Use " + key + "?");
  await f.tick();
  assert.match(f.card(0).text, /This text is not complete/);
  assert.match(f.card(0).text, /Key \[…\]/);
  assert.match(f.card(2).text, /The key is \[…\].*Use \[…\]\?/s);
  assert.ok(!JSON.stringify([f.calls, f.rows()]).includes(key));
  assert.doesNotMatch(f.card(1).text, /not complete/);
  assert.deepEqual(f.card(1).labels, ["Yes", "No"]);
});

test("the owner learns that the agent has not got the answer", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = world(t);
  f.ask("OK-1");
  await f.tick();
  f.flags.deaf = true;
  const run = f.click("Yes");
  for (let i = 0; i < 5; i++) {
    for (let k = 0; k < 20; k++) await new Promise(setImmediate);
    t.mock.timers.tick(4000);
  }
  await run;
  assert.match(
    f.card().text,
    /→ Yes.*does not show that the agent has got it/s,
  );
  assert.equal(f.comments.filter((c) => c.kind === "user").length, 1);
});

test("a failed answer keeps the buttons, and nothing is written twice", async (t) => {
  const f = world(t);
  f.ask("OK-1");
  f.ask("OK-2");
  await f.tick();
  f.flags.down = true;
  await f.click(f.press("Yes", {}, 0));
  assert.match(f.said(), /BB did not accept the answer/);
  assert.deepEqual(f.states(), ["shown", "shown"]);
  f.flags.down = false;
  await f.click(f.press("Yes", {}, 0));
  // BB has saved the comment, but its reply is lost.
  f.flags.lost = Error("timeout");
  await f.click(f.press("No", {}, 1));
  assert.match(f.said(), /BB did not accept the answer/);
  f.flags.lost = undefined;
  await f.click(f.press("No", {}, 1));
  assert.deepEqual(f.heard, ["OK-1: Yes", "OK-2: No"]);
  assert.match(f.card(1).text, /→ No\s+The agent has got it/);
  assert.deepEqual(f.states(), ["closed", "closed"]);
});

test("a restart keeps the cards and finishes a saved answer", async (t) => {
  const f = world(t);
  const restart = async () => {
    f.approvals.stop();
    f.approvals = f.make();
    await f.tick();
  };
  f.ask("OK-1");
  await f.tick();
  // The bot stopped between the press and BB.
  assert.ok(f.approvals.click(f.press("Yes")));
  assert.deepEqual(f.states(), ["sending"]);
  await restart();
  assert.deepEqual(f.heard, ["OK-1: Yes"]);
  assert.match(f.card().text, /The agent has got it/);
  // The bot stopped between BB and the note on the card.
  const two = f.ask("OK-2");
  await f.tick();
  assert.ok(f.approvals.click(f.press("No")));
  f.say(two.id, "user", "No", 1);
  await restart();
  assert.equal(f.heard.length, 1);
  assert.match(f.card().text, /→ No\s+The agent has got it/);
  assert.equal(f.sent("sendRichMessage").length, 2);
});

test("a press and the timer do not answer twice", async (t) => {
  const f = world(t);
  f.ask("OK-1");
  await f.tick();
  const run = f.approvals.click(f.press("Yes"));
  await Promise.all([run(), f.tick()]);
  assert.deepEqual(f.heard, ["OK-1: Yes"]);
  assert.match(f.card().text, /The agent has got it/);
});

test("a press during a check of the queue is not lost", async (t) => {
  const f = world(t);
  f.ask("OK-1");
  await f.tick();
  f.flags.before = async (method) => {
    if (method !== "listComments") return;
    f.flags.before = undefined;
    await f.click("Yes");
  };
  await f.tick();
  assert.deepEqual(f.heard, ["OK-1: Yes"]);
  assert.match(f.card().text, /→ Yes\s+The agent has got it/);
});

test("a card that Telegram did not confirm is sent again, any copy works", async (t) => {
  const f = world(t);
  f.ask("OK-1");
  f.flags.telegram = Error("timeout");
  await f.tick();
  assert.deepEqual(f.states(), ["wait"]);
  const lost = f.press("Yes");
  await f.tick();
  assert.equal(f.sent("sendRichMessage").length, 1);
  f.flags.telegram = undefined;
  await f.later();
  const spare = f.card().message;
  assert.notEqual(spare, lost.message.message_id);
  await f.click(lost);
  assert.deepEqual(f.heard, ["OK-1: Yes"]);
  assert.deepEqual(
    f.sent("deleteMessage").map((c) => c.body.message_id),
    [spare],
  );
  assert.deepEqual(f.logs, [
    "A card did not reach Telegram: no answer, next attempt in 1 min",
  ]);
});

test("a card is sent until it arrives, less and less often", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const f = world(t);
  f.flags.telegram = Error("timeout");
  f.ask("OK-1");
  for (const pause of [0, 1, 5, 15, 60, 60]) {
    if (pause) {
      const count = f.sent("sendRichMessage").length;
      t.mock.timers.setTime(Date.now() + pause * minute - 1);
      await f.tick();
      assert.equal(f.sent("sendRichMessage").length, count);
      t.mock.timers.setTime(Date.now() + 1);
    }
    await f.tick();
    f.approvals.stop();
    f.approvals = f.make();
  }
  assert.equal(f.sent("sendRichMessage").length, 6);
  assert.equal(f.approvals.status().unsent, 1);
  // The owner has unblocked the bot.
  f.flags.telegram = undefined;
  await f.approvals.retry();
  assert.deepEqual(f.approvals.status(), {
    trouble: undefined,
    open: 1,
    unsent: 0,
  });
});

test("a card that Telegram rejects comes in a simpler form", async (t) => {
  const f = world(t);
  const linked = (b) => /"url"/.test(JSON.stringify(b.reply_markup));
  f.flags.dislikes = linked;
  f.ask("OK-1");
  await f.tick();
  assert.deepEqual(f.card().labels, ["Yes", "No"]);
  assert.match(f.card().text, /Publish the post\./);
  await f.click("Yes");
  assert.match(f.card().text, /→ Yes\s+The agent has got it/);
  f.flags.dislikes = (b) =>
    linked(b) || b.rich_message?.blocks.some((x) => x.type === "heading");
  f.ask("OK-2");
  await f.tick();
  assert.match(f.card().text, /Publish \*\*the post\*\*\..*May I publish/s);
  await f.click("No");
  assert.deepEqual(f.heard, ["OK-1: Yes", "OK-2: No"]);
});

test("the owner learns why the queue is silent", async (t) => {
  const f = world(t);
  f.flags.down = true;
  await f.tick();
  assert.equal(f.approvals.status().trouble, "down");
  for (const plugins of [
    [],
    [{ id: "tasks", enabled: false, status: "disabled" }],
    [{ id: "tasks", enabled: true, status: "error" }],
  ]) {
    f.flags.plugins = plugins;
    await f.tick();
    assert.equal(f.approvals.status().trouble, "noTasks");
  }
  f.flags.down = false;
  await f.tick();
  assert.equal(f.approvals.status().trouble, undefined);
});

test("the bot speaks Russian too", async (t) => {
  const f = world(t);
  f.flags.language = "ru";
  f.ask("OK-1");
  await f.tick();
  assert.deepEqual(f.card().labels, ["Да", "Нет", "Открыть в BB"]);
  assert.deepEqual(
    f.card().raw.reply_markup.inline_keyboard[0].map((b) => b.style),
    ["success", "danger"],
  );
  await f.click("Да");
  assert.deepEqual(f.heard, ["OK-1: Да"]);
  assert.match(f.card().text, /Агент получил ответ/);
});

test("an outage of BB does not repeat or lose cards", async (t) => {
  const f = world(t);
  f.ask("OK-1");
  await f.tick();
  f.flags.down = true;
  await f.tick();
  await f.tick();
  assert.deepEqual(f.states(), ["shown"]);
  assert.equal(f.logs.length, 1);
  f.flags.down = false;
  await f.tick();
  assert.equal(f.sent("sendRichMessage").length, 1);
  assert.equal(f.approvals.status().open, 1);
});

test("the queue is checked twice a minute", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = world(t);
  await f.tick();
  f.ask("OK-1");
  t.mock.timers.tick(minute / 2);
  for (let i = 0; i < 50; i++) await new Promise(setImmediate);
  assert.equal(f.cards().length, 1);
  f.approvals.stop();
  f.ask("OK-2");
  t.mock.timers.tick(10 * minute);
  for (let i = 0; i < 50; i++) await new Promise(setImmediate);
  assert.equal(f.cards().length, 1);
});

test("a queue that starts later than the bot is found in seconds", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = world(t);
  f.flags.down = true;
  f.flags.plugins = [];
  f.ask("OK-1");
  await f.tick();
  assert.equal(f.approvals.status().trouble, "noTasks");
  f.flags.down = false;
  t.mock.timers.tick(5000);
  for (let i = 0; i < 50; i++) await new Promise(setImmediate);
  assert.equal(f.approvals.status().trouble, undefined);
  assert.equal(f.cards().length, 1);
});

test("at most ten cards wait at once", async (t) => {
  const f = world(t);
  for (let n = 1; n <= 12; n++) f.ask("OK-" + n);
  await f.tick();
  assert.equal(f.approvals.status().open, 10);
  await f.click("Yes");
  await f.tick();
  assert.equal(f.sent("sendRichMessage").length, 11);
});

test("a voice reply is an answer in the owner's words", async (t) => {
  const heard = ["Yes, publish", undefined, "No"];
  const f = world(t, { transcribe: async () => heard.shift() });
  const voice = { file_id: "f", file_unique_id: "u", duration: 3 };
  const spoken = () => f.write(undefined, { voice });
  f.ask("OK-1");
  await f.tick();
  await spoken();
  assert.deepEqual(f.heard, ["OK-1: Yes, publish"]);
  f.ask("OK-2");
  await f.tick();
  await spoken();
  assert.match(f.said(), /Could not make out the recording/);
  // The owner pressed a button while the recording was being recognised.
  const run = f.approvals.reply(f.words(undefined, { voice }));
  await f.click("Yes");
  await run();
  assert.deepEqual(f.heard.slice(1), ["OK-2: Yes"]);
  assert.match(f.said(), /your answer was not sent/);
});

test("cards are silent at the owner's night", async (t) => {
  const f = world(t);
  f.ask("OK-1");
  await f.tick();
  assert.equal(f.card().raw.disable_notification, undefined);
  f.flags.silent = true;
  f.ask("OK-2");
  await f.tick();
  assert.equal(f.card().raw.disable_notification, true);
});

test("closed requests are forgotten after thirty days", async (t) => {
  const f = world(t);
  f.ask("OK-1");
  await f.tick();
  await f.click("Yes");
  await f.tick();
  assert.deepEqual(f.states(), ["closed"]);
  t.mock.timers.enable({
    apis: ["Date"],
    now: Date.now() + 31 * 1440 * minute,
  });
  await f.tick();
  assert.deepEqual(f.states(), []);
});
