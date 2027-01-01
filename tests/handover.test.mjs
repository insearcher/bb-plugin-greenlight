import test from "node:test";
import assert from "node:assert/strict";
import { owner } from "./tasks.mjs";
import { forum, groupsWorld, person } from "./groups-world.mjs";

const later = () => Date.now() + 1000;
// The leading thread asks, and the owner sees the card.
async function asked(t, options) {
  const f = await groupsWorld(t, options);
  f.pins.thr_a = Date.now() - 1000;
  const task = f.request("OK-1");
  await f.tick();
  return Object.assign(f, {
    task,
    // Another thread takes the pin over.
    replace(id = "thr_new", at = later()) {
      delete f.pins.thr_a;
      f.threads[id] = "proj_a";
      f.pins[id] = at;
    },
    yes: () => f.press(owner, f.card(owner, "OK-1"), "Yes"),
  });
}

test("an answer goes to the thread that has taken over", async (t) => {
  const f = await asked(t);
  f.replace();
  f.flags.handedOver = true;
  const card = f.card(owner, "OK-1");
  await f.press(owner, card, "Yes");
  const [[thread, text], ...others] = f.told;
  assert.deepEqual([thread, others], ["thr_new", []]);
  assert.match(text, /^New comment on task OK-1 from You: Yes\n/);
  assert.match(text, /taken its place as the pinned thread/);
  assert.match(text, /bb tasks show OK-1 --json/);
  // The old thread hears nothing, and the task has the answer.
  assert.deepEqual(f.heard, []);
  const last = f.comments.at(-1);
  assert.deepEqual([last.kind, last.body], ["user", "Yes"]);
  assert.match(f.last(owner).text, /→ Yes\s+The thread that asked has been re/);
  // A second press on the old buttons does not send it again.
  await f.later();
  await f.press(owner, card, "Yes");
  assert.equal(f.told.length, 1);
  assert.match(f.last(owner).text, /The thread that asked has been replaced/);
});

test("the same in a group, in the owner's own words", async (t) => {
  const f = await groupsWorld(t, { settings: { language: "ru" } });
  await f.write(forum, person, "/approvals", { topic: 7 });
  await f.press(owner, f.last(owner), "Shop");
  f.pins.thr_a = 1;
  f.request("OK-1");
  await f.tick();
  delete f.pins.thr_a;
  f.archived.add("thr_a");
  f.threads.thr_new = "proj_a";
  f.pins.thr_new = later();
  f.flags.handedOver = true;
  await f.write(forum, person, "Да, но короче", {
    to: f.card(forum, "OK-1").message,
  });
  assert.match(f.told[0][1], /from You: Да, но короче\n/);
  assert.match(f.last(forum).text, /Тред, который спрашивал, сменился/);
});

test("a thread that is gone for good is replaced too", async (t) => {
  const f = await asked(t);
  f.replace();
  delete f.threads.thr_a;
  f.flags.handedOver = true;
  await f.yes();
  assert.equal(f.told[0][0], "thr_new");
});

for (const [what, change] of [
  [
    "the thread still leads",
    (f) => ((f.threads.thr_new = "proj_a"), (f.pins.thr_new = later())),
  ],
  ["nobody has taken over", (f) => delete f.pins.thr_a],
  [
    "two threads were pinned since",
    (f) => (f.replace(), f.replace("thr_other")),
  ],
  [
    "the other thread was pinned before the question",
    (f) => f.replace("thr_new", Date.now() - 60_000),
  ],
  [
    "the new thread leads another project",
    (f) => (f.replace(), (f.threads.thr_new = "proj_b")),
  ],
  [
    "the new thread is archived",
    (f) => (f.replace(), f.archived.add("thr_new")),
  ],
  [
    "the threads are outside of a project",
    (f) => (f.replace(), f.projects.shift()),
  ],
  ["BB does not say", (f) => (f.replace(), (f.flags.noThreads = true))],
])
  test("the thread that asked gets the answer: " + what, async (t) => {
    const f = await asked(t);
    change(f);
    await f.yes();
    assert.deepEqual(f.heard, ["OK-1: Yes"]);
    assert.deepEqual(f.told, []);
    assert.match(f.last(owner).text, /The agent has got it/);
  });

test("the new thread is found among many", async (t) => {
  const f = await asked(t);
  for (let i = 0; i < 250; i++) f.threads["thr_old" + i] = "proj_a";
  f.replace();
  f.flags.handedOver = true;
  await f.yes();
  assert.equal(f.told[0][0], "thr_new");
});

test("a helper that has never led the project keeps its answers", async (t) => {
  const f = await groupsWorld(t);
  f.threads.thr_lead = "proj_a";
  f.pins.thr_lead = 1;
  f.request("OK-1");
  await f.tick();
  delete f.pins.thr_lead;
  f.threads.thr_new = "proj_a";
  f.pins.thr_new = later();
  await f.tick();
  await f.press(owner, f.card(owner, "OK-1"), "No");
  assert.deepEqual(f.heard, ["OK-1: No"]);
  assert.deepEqual(f.told, []);
});

test("a thread may be pinned after it has asked", async (t) => {
  const f = await groupsWorld(t);
  f.request("OK-1");
  await f.tick();
  f.pins.thr_a = later();
  await f.tick();
  delete f.pins.thr_a;
  f.threads.thr_new = "proj_a";
  f.pins.thr_new = later() + 1000;
  f.flags.handedOver = true;
  await f.press(owner, f.card(owner, "OK-1"), "Yes");
  assert.equal(f.told.length, 1);
});

test("a new thread that asks again gets its answer as usual", async (t) => {
  const f = await asked(t);
  f.replace();
  f.say(f.task.id, "agent", "I have taken over. Publish?").threadId = "thr_new";
  await f.tick();
  await f.tick();
  await f.press(owner, f.last(owner), "Yes");
  assert.deepEqual(f.heard, ["OK-1: Yes"]);
  assert.deepEqual(f.told, []);
});

test("an answer that the new thread does not get is reported, not repeated", async (t) => {
  const f = await asked(t);
  f.replace();
  f.flags.handedOver = true;
  f.flags.noSend = true;
  await f.yes();
  assert.match(f.last(owner).text, /does not show that the agent has got it/);
  f.flags.noSend = false;
  await f.later();
  assert.deepEqual(f.told, []);
  assert.equal(f.comments.filter((c) => c.kind === "user").length, 1);
});
