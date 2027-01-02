import test from "node:test";
import assert from "node:assert/strict";
import { complaint } from "../lib/card.ts";
import { forms } from "../lib/store.ts";
import { owner, textOf } from "./tasks.mjs";
import { world } from "./world.mjs";
import { forum, groupsWorld, person } from "./groups-world.mjs";

const blocksOf = (card) => card.raw.rich_message.blocks;
const folded = (card) => blocksOf(card).find((b) => b.type === "details");
// What the owner sees without a tap.
const seen = (card) =>
  blocksOf(card)
    .filter((b) => b.type !== "details")
    .map(textOf)
    .join("\n");
const styles = (card) =>
  card.raw.reply_markup.inline_keyboard.flat().map((b) => b.style ?? null);
const sentences = (word, n) =>
  Array.from({ length: n }, (_, i) => `${word} ${i} is here.`).join(" ");

test("a long request is folded, and nothing of it is lost", async (t) => {
  const f = world(t);
  const description = ["Post", "Price", "Risk", "Undo"]
    .map((word) => sentences(word, 30))
    .join("\n\n");
  f.ask("OK-1", { description });
  await f.tick();
  const card = f.card();
  assert.match(seen(card), /^OK-1 · /);
  assert.equal(blocksOf(card)[0].type, "heading");
  assert.match(seen(card), /Post 0 is here\..*May I publish it\?/s);
  assert.ok(seen(card).length < 600, String(seen(card).length));
  // The beginning ends with a whole sentence.
  assert.match(textOf(blocksOf(card)[1]), /is here\. …$/);
  assert.equal(textOf(folded(card).summary), "More");
  assert.equal(folded(card).is_open, undefined);
  for (const part of description.split("\n\n"))
    assert.ok(folded(card).blocks.some((b) => textOf(b) === part));
});

test("a short request is shown as a whole", async (t) => {
  const f = world(t);
  f.ask("OK-1", { description: "One short thing.\n\nAnd one more." });
  await f.tick();
  assert.equal(folded(f.card()), undefined);
  assert.match(seen(f.card()), /One short thing.*one more.*May I/s);
});

test("a later note does not take the place of the question", async (t) => {
  const f = world(t);
  const task = f.ask("OK-1");
  f.say(task.id, "agent", "I answer for this task now.");
  await f.tick();
  assert.match(seen(f.card()), /May I publish it\?/);
  assert.doesNotMatch(seen(f.card()), /I answer for this task/);
  assert.match(textOf(folded(f.card())), /added something.*I answer for/s);
  await f.click("Yes");
  assert.deepEqual(f.heard, ["OK-1: Yes"]);
  // The owner has answered that question, so the next one counts.
  f.say(task.id, "agent", "Done. Also in the other channel?");
  await f.tick();
  assert.match(seen(f.card()), /Also in the other channel\?/);
  assert.equal(folded(f.card()), undefined);
});

test("without a question mark the words of the first thread count", async (t) => {
  const f = world(t);
  const task = f.ask("OK-1", { description: "Sign the form." });
  f.comments.splice(0);
  f.say(task.id, "agent", "The form is not ready yet.");
  f.say(task.id, "agent", "Now it is ready. Write when it is done.");
  f.say(task.id, "agent", "I answer for this task now.").threadId = "thr_b";
  await f.tick();
  assert.match(seen(f.card()), /Sign the form.*Now it is ready/s);
  assert.doesNotMatch(seen(f.card()), /not ready yet|I answer for/);
  assert.match(textOf(folded(f.card())), /not ready yet.*I answer for/s);
});

test("the beginning has no title without a text, and a long question is folded", async (t) => {
  const f = world(t);
  const description = `Short.\n\n**What is important**\n\n${sentences("Post", 40)}`;
  const task = f.ask("OK-1", { description });
  f.say(task.id, "agent", sentences("Ask", 60) + " May I?");
  await f.tick();
  assert.doesNotMatch(seen(f.card()), /What is important/);
  assert.match(seen(f.card()), /Short\..*Ask 0 is here/s);
  assert.ok(seen(f.card()).length < 500);
  assert.match(textOf(folded(f.card())), /What is important.*Ask 59 is/s);
});

test("a request with a form begins with its question", async (t) => {
  const f = world(t);
  const bb = f.bb;
  const task = f.ask("OK-1", { title: "Scene", description: "All about it." });
  const text = "Which scene do you like?\n\nI would take the first one.";
  const { id } = f.say(task.id, "agent", text);
  forms(bb).set(id, { options: ["Garden", "Station", "Neither"] });
  await f.tick();
  assert.equal(seen(f.card()), text.replace("\n\n", "\n"));
  assert.equal(textOf(blocksOf(f.card())[0]), "Which scene do you like?");
  assert.equal(blocksOf(f.card())[0].type, "heading");
  assert.match(textOf(folded(f.card())), /OK-1 · Scene.*All about it/s);
  const { labels } = f.card();
  assert.deepEqual(labels, ["Garden", "Station", "Neither", "Open in BB"]);
  // A long answer needs the whole width.
  for (const line of f.card().raw.reply_markup.inline_keyboard)
    assert.equal(line.length, 1);
  assert.deepEqual(styles(f.card()), ["primary", "primary", "primary", null]);
  // A button that this card has never had.
  const data = f.press("Station").data.replace(/^gl:1:/, "gl:7:");
  assert.match(await f.click(f.press("Station", { data })), /closed/);
  assert.deepEqual(f.heard, []);
  // A note changes neither the card nor the question.
  const sent = f.sent("sendRichMessage").length;
  f.say(task.id, "agent", "I answer for this task now.");
  await f.tick();
  assert.equal(f.sent("sendRichMessage").length, sent);
  assert.deepEqual(f.states(), ["shown"]);
  await f.click("Station");
  assert.deepEqual(f.heard, ["OK-1: Station"]);

  const two = f.ask("OK-2");
  const ask = f.comments.findLast(
    (c) => c.taskId === two.id && c.kind === "agent",
  );
  forms(bb).set(ask.id, { todo: true });
  await f.tick();
  assert.deepEqual(f.card().labels, ["Done", "Skip", "Open in BB"]);
  assert.deepEqual(styles(f.card()), ["success", "danger", null]);
  // Another text of the task is another request.
  two.description = "Something else.";
  await f.tick();
  assert.equal(f.sent("sendRichMessage").length, sent + 2);
  await f.click("Done");
  assert.equal(f.heard.at(-1), "OK-2: Done");
});

test("a card that Telegram does not like comes without formatting", async (t) => {
  const f = world(t);
  f.flags.dislikes = (body) => /"details"/.test(JSON.stringify(body));
  f.ask("OK-1", { description: sentences("Post", 60) });
  await f.tick();
  assert.match(f.card().text, /Post 0 is.*Post 59 is.*May I publish it\?/s);
});

test("a card with the old look is changed in its place", async (t) => {
  const f = world(t);
  f.ask("OK-1", { description: sentences("Post", 60) });
  f.ask("OK-2");
  await f.tick();
  const db = f.bb.storage.database();
  const old = db.prepare("SELECT id, payload FROM requests").all();
  for (const { id, payload } of old) {
    const { look: _, ...rest } = JSON.parse(payload);
    db.prepare("UPDATE requests SET payload=? WHERE id=?").run(
      JSON.stringify(rest),
      id,
    );
  }
  const before = f.sent("sendRichMessage").length;
  f.flags.telegram = Error("No network");
  await f.tick();
  f.flags.telegram = undefined;
  const failed = f.sent("editMessageText").length;
  await f.tick();
  await f.tick();
  assert.equal(f.sent("sendRichMessage").length, before);
  assert.equal(f.sent("editMessageText").length, failed + 2);
  assert.ok(folded(f.card(0)));
  assert.deepEqual(f.card(0).labels, ["Yes", "No", "Open in BB"]);
  await f.click(f.press("Yes", {}, 0));
  assert.deepEqual(f.heard, ["OK-1: Yes"]);
});

test("an agent learns what is wrong with the text of a card", () => {
  const good = "May I post it?\n\nIt goes to the channel. I would do it.";
  assert.equal(complaint(good, {}), undefined);
  assert.equal(complaint("Sign the form.", { todo: true }), undefined);
  for (const [text, form, why] of [
    ["Is ".repeat(80) + "it?", {}, /first line has 243 characters/],
    ["I answer for this task now.", {}, /not a question/],
    ["Sign the form.", {}, /not a question/],
    [good + " More.".repeat(100), {}, /limit is 600/],
    [good + "\n\n- One\n- Two", {}, /without headings, lists/],
    [good + "\n## Risk", {}, /without headings, lists/],
    [good, { options: ["A"] }, /from 2 to 6/],
    [good, { options: [..."ABCDEFG"] }, /from 2 to 6/],
    [good, { options: ["A", "A", "B"] }, /are the same/],
    [good, { options: ["A", "B".repeat(41)] }, /from 1 to 40/],
    [good, { options: ["A", ""] }, /from 1 to 40/],
  ])
    assert.match(complaint(text, form) ?? "", why, text.slice(0, 40));
});

test("the command sends only a request that is short enough", async (t) => {
  const f = await groupsWorld(t);
  const ask = (...args) => f.harness.behavior.runCli(["ask", ...args], {});
  const task = f.ask("OK-1", { status: "backlog" });
  assert.match((await ask("X-1")).stderr, /only the queue OK/);
  assert.match((await ask("OK-9")).stderr, /no task OK-9/);
  f.say(task.id, "agent", "Well. ".repeat(200));
  const long = await ask("OK-1");
  assert.equal(long.exitCode, 1);
  assert.match(long.stderr, /not a question|characters/);
  assert.equal(task.status, "backlog");
  f.say(task.id, "agent", "Which one?\n\nI would take the first.");
  const both = await ask("OK-1", "--todo", "--option", "A", "--option", "B");
  assert.notEqual(both.exitCode, 0);
  const sent = await ask("ok-1", "--option", "A", "--option", "B");
  assert.equal(sent.exitCode, 0);
  assert.match(sent.stdout, /will get the card/);
  assert.equal(task.status, "in_review");
  await f.settle();
  assert.deepEqual(f.last(owner).labels, ["A", "B", "Open in BB"]);
  f.say(task.id, "user", "B");
  assert.match((await ask("OK-1")).stderr, /Write the question first/);
  f.flags.down = true;
  assert.match((await ask("OK-1")).stderr, /does not answer/);
});

test("the owner's words under an older copy with other buttons count", async (t) => {
  const f = await groupsWorld(t);
  await f.connect(forum, "Shop", 7);
  const task = f.request("OK-1");
  const { id } = f.comments.findLast((c) => c.taskId === task.id && c.threadId);
  forms(f.bb).set(id, { options: ["Garden", "Station"] });
  await f.tick();
  const { kicked } = f.chats.get(forum);
  f.chats.get(forum).kicked = true;
  await f.later();
  f.chats.get(forum).kicked = kicked;
  const old = f.last(forum).message;
  await f.write(forum, person, "The garden, but at night", { to: old });
  assert.deepEqual(f.heard, ["OK-1: The garden, but at night"]);
});

test("the thread with the latest note gets the answer once", async (t) => {
  const f = await groupsWorld(t);
  f.pins.thr_a = Date.now() - 1000;
  const task = f.request("OK-1");
  const { id } = f.comments.findLast((c) => c.taskId === task.id && c.threadId);
  forms(f.bb).set(id, {});
  await f.tick();
  // Another thread takes the pin over and says so.
  delete f.pins.thr_a;
  f.threads.thr_new = "proj_a";
  f.pins.thr_new = Date.now() + 1000;
  const note = f.say(task.id, "agent", "I answer for this task now.");
  note.threadId = "thr_new";
  await f.tick();
  await f.press(owner, f.last(owner), "Yes");
  assert.deepEqual(f.heard, ["OK-1: Yes"]);
  assert.deepEqual(f.told, []);
});
