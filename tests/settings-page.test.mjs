import test from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import {
  botId,
  person,
  pluginWorld,
  secretOf,
  token,
  write,
} from "./plugin-world.mjs";

// The page of the settings on top of the running plugin, step by step.
const window = new Window({ url: "https://demo.getbb.app/settings" });
for (const key of [...Object.getOwnPropertyNames(window), "window"])
  if (!(key in globalThis))
    Object.defineProperty(globalThis, key, {
      value: key === "window" ? window : window[key],
      configurable: true,
      writable: true,
    });
const { loadPluginApp, renderSlot } =
  await import("@get-bb/plugin-sdk/testing/app");
const { fireEvent, waitFor } = await import("@testing-library/react");
const app = await loadPluginApp(() => import("../app.tsx"));

test("the page leads from an empty plugin to a working bot and back", async (t) => {
  const f = await pluginWorld(t, { paired: false });
  let page;
  let broken = false;
  const call = (method) => async (input) => {
    if (broken) throw Error("PRIVATE_DETAIL");
    return f.rpc(method, input ?? null);
  };
  const open = () => {
    page?.unmount();
    page = renderSlot(
      app.settingsSections[0],
      {},
      {
        rpc: Object.fromEntries(
          ["setup", "invite", "release", "createQueue"].map((m) => [
            m,
            call(m),
          ]),
        ),
      },
    );
  };
  t.after(() => page?.unmount());
  const shows = (pattern, timeout = 1000) =>
    waitFor(() => assert.match(page.container.textContent, pattern), {
      timeout,
    });
  const press = (name) => fireEvent.click(page.getByRole("button", { name }));

  assert.equal(app.settingsSections.length, 1);
  await f.state("key");
  open();
  await shows(/Paste the key of your bot/);
  assert.equal(page.queryByRole("button"), null);

  // The page notices the saved key by itself.
  await f.set({ botToken: token });
  await shows(/The key works: this is Desk \(@test_bot\)/, 5000);
  press("Get the link");
  const link = await page.findByRole("link");
  assert.match(link.href, /^https:\/\/t\.me\/test_bot\?start=[\w-]{24}$/);
  assert.equal(link.target, "_blank");
  await shows(/The link works once and expires at \d/);

  f.push(write(100, person, "/start " + secretOf(link.href)));
  await f.ready();
  // The browser has told where the owner opens BB.
  assert.equal(
    (await f.bb.storage.kv.get("place")).address,
    "https://demo.getbb.app",
  );
  open();
  await shows(/@test_bot is working\..*waiting for you: 0/);
  assert.equal(page.queryByRole("link"), null);

  await f.set({ queue: "ASK" });
  await f.until(async () => (await f.rpc("setup")).trouble);
  open();
  await shows(/BB Tasks has no project with the prefix ASK/);
  press("Create the queue");
  await f.until(async () => !(await f.rpc("setup")).trouble);
  assert.equal(f.projects.at(-1).prefix, "ASK");

  // One accidental click does not release the bot.
  press("Change the owner");
  await shows(/The bot will forget you/);
  press("Keep");
  assert.equal((await f.rpc("setup")).paired, true);
  press("Change the owner");
  press("Forget me");
  await f.state("pairing");
  await f.set({ language: "ru" });
  open();
  await shows(/Теперь покажите боту, кто вы/);

  broken = true;
  press("Получить ссылку");
  await shows(/Не получилось\. Попробуйте ещё раз/);
  assert.doesNotMatch(page.container.textContent, /PRIVATE_DETAIL/);
  broken = false;
  press("Получить ссылку");
  await page.findByRole("link");
  assert.equal(page.queryByRole("alert"), null);
});

test("the page lists the projects with a chat and disconnects one", async (t) => {
  const f = await pluginWorld(t);
  const room = { project: "proj_a", name: "Shop", chat: -5, title: "Work" };
  await f.bb.storage.kv.set("rooms", {
    ...{ botId, ownerId: person.id },
    rooms: [
      room,
      { ...room, project: "proj_b", name: "Blog", topic: 7, lost: true },
    ],
  });
  await f.restart();
  await f.ready();
  const page = renderSlot(
    app.settingsSections[0],
    {},
    {
      rpc: Object.fromEntries(
        ["setup", "disconnect"].map((m) => [
          m,
          (input) => f.rpc(m, input ?? null),
        ]),
      ),
    },
  );
  t.after(() => page.unmount());
  const text = () => page.container.textContent;
  await waitFor(() => assert.match(text(), /Shop → Work/));
  assert.match(text(), /send \/approvals@test_bot there/);
  assert.match(text(), /Blog → Work: Telegram did not accept the last card/);
  fireEvent.click(page.getByRole("button", { name: "Disconnect: Shop" }));
  await waitFor(() => assert.doesNotMatch(text(), /Shop → Work/));
  assert.match(text(), /Blog → Work/);
  assert.deepEqual(
    (await f.rpc("setup")).rooms.map((r) => r.project),
    ["proj_b"],
  );
});

test("the page shows the group with all projects and disconnects it", async (t) => {
  const f = await pluginWorld(t);
  const open = () => {
    const page = renderSlot(
      app.settingsSections[0],
      {},
      {
        rpc: Object.fromEntries(
          ["setup", "stopFeed"].map((m) => [
            m,
            (input) => f.rpc(m, input ?? null),
          ]),
        ),
      },
    );
    t.after(() => page.unmount());
    return page;
  };
  const text = (page) => page.container.textContent;
  await f.ready();
  const empty = open();
  await waitFor(() =>
    assert.match(text(empty), /send \/projects@test_bot there/),
  );
  empty.unmount();
  const topic = { topic: 7, card: 8 };
  await f.bb.storage.kv.set("feed", {
    ...{ botId, ownerId: person.id, chat: -1005, title: "Work" },
    ...{ alive: Date.now(), overview: topic },
    topics: [{ ...topic, project: "proj_a", name: "Shop" }],
  });
  await f.restart();
  await f.ready();
  const page = open();
  await waitFor(() => assert.match(text(page), /All projects → Work/));
  fireEvent.click(
    page.getByRole("button", { name: "Disconnect: All projects in one group" }),
  );
  await waitFor(() => assert.doesNotMatch(text(page), /All projects → Work/));
  assert.match(text(page), /send \/projects@test_bot there/);
  assert.equal((await f.rpc("setup")).feed, undefined);
});
