import assert from "node:assert/strict";
import {
  createFakePluginHost,
  makePluginAgentConfigurationContext,
} from "@get-bb/plugin-sdk/testing";
import register from "../server.ts";
import { fakeTasks, owner, textOf } from "./tasks.mjs";

// The whole plugin as BB starts it: settings, storage, polling loop, command
// line and settings page. Only BB and Telegram are simulated.
export const botId = 70000;
export const token = botId + ":" + "z".repeat(34);
export const person = { id: owner, is_bot: false, first_name: "Me" };
export const stranger = { id: 777, is_bot: false, first_name: "Stranger" };
export const secretOf = (link) => new URL(link).searchParams.get("start");
export const write = (update_id, from, text, fields = {}) => ({
  update_id,
  message: {
    message_id: update_id,
    date: Math.floor(Date.now() / 1000),
    from,
    chat: { id: from.id, type: "private" },
    text,
    ...fields,
  },
});

export async function pluginWorld(
  t,
  { settings = {}, paired = true, transcribe } = {},
) {
  const tasks = fakeTasks();
  const flags = Object.assign(tasks.flags, {
    // What the Bot API answers instead of a result, by method.
    refuse: {},
    webhook: "",
  });
  const { bb, harness } = createFakePluginHost({
    pluginId: "greenlight",
    settings: { ...(paired && { botToken: token }), ...settings },
    sdk: {
      plugins: tasks.sdk,
      system: { transcribeVoice: transcribe ?? (async () => ({ text: "" })) },
    },
  });
  const { kv } = bb.storage;
  if (paired) {
    await kv.set("binding", { botId, ownerId: owner, offset: 8, pairedAt: 10 });
    await kv.set("offset", 8);
  }
  // The polling loop receives whatever the test puts here.
  const feed = [];
  const calls = [];
  const methods = [];
  const tokens = new Set();
  let id = 500;
  let wake = () => {};
  const push = (...updates) => {
    feed.push(...updates);
    wake();
  };
  const fetch = t.mock.method(globalThis, "fetch", async (target, params) => {
    const url = String(target);
    if (!url.startsWith("https://api.telegram.org/"))
      return tasks.download(target);
    if (url.includes("/file/bot")) return new Response("OggS");
    const [, bearer, method] = url.match(/\/bot([^/]+)\/(\w+)$/);
    tokens.add(bearer);
    methods.push(method);
    const refusal = flags.refuse[method];
    if (refusal)
      return Response.json(
        { ok: false, error_code: refusal, description: "PRIVATE " + bearer },
        { status: refusal },
      );
    const reply = (result) => Response.json({ ok: true, result });
    const bot = Number(bearer.split(":")[0]);
    if (method === "getMe")
      return reply({
        id: bot,
        is_bot: true,
        username: bot === botId ? "test_bot" : "other_bot",
        first_name: bot === botId ? "Desk" : "Other",
      });
    if (method === "getWebhookInfo") return reply({ url: flags.webhook });
    if (method === "getFile") return reply({ file_path: "voice/file_1.oga" });
    if (method === "answerCallbackQuery") return reply(true);
    const body =
      params.body instanceof FormData
        ? { form: params.body }
        : JSON.parse(params.body);
    if (method !== "getUpdates") {
      const message = body.message_id ?? ++id;
      calls.push({ method, body, message });
      return reply({
        message_id: message,
        chat: {
          id: Number(body.form?.get("chat_id") ?? body.chat_id),
          type: "private",
        },
        ...(method === "sendDocument" && { document: { file_id: "f" } }),
        ...(method === "sendPhoto" && { photo: [{ file_id: "f" }] }),
        ...(method === "sendVideo" && { video: { file_id: "f" } }),
      });
    }
    const fresh = () => feed.filter((u) => u.update_id >= (body.offset ?? 0));
    while (!fresh().length && body.timeout)
      await new Promise((resolve, reject) => {
        wake = resolve;
        params.signal.addEventListener("abort", () => reject(Error("closed")), {
          once: true,
        });
      });
    return reply(fresh());
  });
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
  const cli = (args) => harness.behavior.runCli(args, {});
  const status = async () => (await cli(["status"])).stdout;
  const until = async (check) => {
    for (let i = 0; i < 400; i++) {
      const value = await check();
      if (value) return value;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.fail("Timed out. " + (await status()));
  };
  const rpc = (method, input = null) => harness.behavior.callRpc(method, input);
  const state = async (name) =>
    until(async () => (await rpc("setup")).state === name);
  return {
    ...tasks,
    ...{ bb, harness, calls, methods, tokens, fetch, push, cli, status, until },
    ...{ rpc, state },
    invite: (
      place = { zone: "Asia/Tokyo", address: "http://localhost:38886" },
    ) => rpc("invite", place),
    ready: () => state("running"),
    said: () =>
      calls
        .filter((c) => c.method === "sendRichMessage")
        .map((c) => textOf(c.body.rich_message)),
    set: (values) => harness.behavior.setSettings(values),
    async restart() {
      await stop();
      service = harness.behavior.runService("telegram");
    },
    instructions: async (origin = { kind: null, pluginId: null }) =>
      (
        await harness.behavior.resolveAgentConfiguration(
          makePluginAgentConfigurationContext({
            project: { id: "proj_demo", name: "Example" },
            host: null,
            provider: { id: "codex" },
            environment: null,
            origin,
          }),
        )
      ).instructions ?? undefined,
  };
}
