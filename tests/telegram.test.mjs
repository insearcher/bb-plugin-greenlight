import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { articles, hideCredentials, literalArticle } from "../lib/article.ts";
import { isQuiet } from "../lib/quiet.ts";
import {
  attachment,
  botApi,
  directMessages,
  recording,
  request,
} from "../lib/telegram.ts";
import { still } from "../lib/still.ts";
import { mp4, textOf } from "./tasks.mjs";

const signal = new AbortController().signal;
const token = "123456:" + "A".repeat(35);
// What Node reports when no address has answered in time.
const unreachable = () =>
  new TypeError("fetch failed", {
    cause: Object.assign(new AggregateError([]), {
      code: "ETIMEDOUT",
      errors: ["ETIMEDOUT", "ENETUNREACH"].map((code) =>
        Object.assign(Error(code), { code, syscall: "connect" }),
      ),
    }),
  });
const network = (t, ...steps) =>
  t.mock.method(globalThis, "fetch", async () => {
    const step = steps.length > 1 ? steps.shift() : steps[0];
    if (step instanceof Error) throw step;
    return step();
  });
const refusal = (code, parameters) => () =>
  Response.json(
    { ok: false, description: "PRIVATE " + token, parameters },
    { status: code },
  );

test("a request that never left the machine is repeated and sent once", async (t) => {
  const sent = () => Response.json({ ok: true, result: { message_id: 5 } });
  const fetch = network(t, unreachable(), unreachable(), sent);
  const result = await botApi(token, signal)("sendRichMessage", { chat_id: 1 });
  assert.deepEqual(result, { message_id: 5 });
  assert.equal(fetch.mock.callCount(), 3);
});

test("a request that may have arrived is never repeated", async (t) => {
  const reset = { code: "ECONNRESET", syscall: "read" };
  for (const step of [
    new TypeError("fetch failed", { cause: { code: "UND_ERR_SOCKET" } }),
    new TypeError("fetch failed", { cause: reset }),
    new TypeError("fetch failed", {
      cause: { errors: [{ syscall: "connect" }, reset] },
    }),
    new TypeError("fetch failed"),
    () => new Response("not JSON"),
  ]) {
    const fetch = network(t, step);
    await assert.rejects(
      botApi(token, signal)("sendRichMessage", { chat_id: 1 }),
      (e) => e.code === 0,
    );
    assert.equal(fetch.mock.callCount(), 1);
    fetch.mock.restore();
  }
});

test("questions to Telegram are repeated, waiting for messages is not", async (t) => {
  const reset = new TypeError("fetch failed", { cause: { syscall: "read" } });
  for (const [method, calls] of [
    ["getFile", 2],
    ["getUpdates", 1],
    ["editMessageText", 1],
  ]) {
    const fetch = network(t, reset, () =>
      Response.json({ ok: true, result: 1 }),
    );
    await botApi(token, signal)(method, {}).catch(() => {});
    assert.equal(fetch.mock.callCount(), calls, method);
    fetch.mock.restore();
  }
});

test("repeating ends after four attempts or together with the bot", async (t) => {
  const fetch = network(t, unreachable());
  await assert.rejects(request("https://example.org/", {}), /fetch failed/);
  assert.equal(fetch.mock.callCount(), 4);
  const stop = new AbortController();
  const waiting = request("https://example.org/", { signal: stop.signal });
  setTimeout(() => stop.abort(), 20);
  await assert.rejects(waiting, { name: "AbortError" });
  assert.equal(fetch.mock.callCount(), 5);
});

test("an error never shows the key or what Telegram has written", async (t) => {
  network(t, refusal(403));
  await assert.rejects(botApi(token, signal)("sendRichMessage"), (e) => {
    assert.equal(e.code, 403);
    assert.doesNotMatch(String(e.stack) + JSON.stringify(e), /PRIVATE|AAAA/);
    return true;
  });
});

test("a short pause that Telegram asks for is kept, others are not repeated", async (t) => {
  const done = () =>
    Response.json({
      ok: true,
      result: { message_id: 5, chat: { id: 42, type: "private" } },
    });
  const send = () =>
    directMessages(botApi(token, signal), 42, signal)("sendRichMessage", {});
  let fetch = network(t, refusal(429, { retry_after: 1 }), done);
  assert.equal(await send(), 5);
  assert.equal(fetch.mock.callCount(), 2);
  fetch.mock.restore();
  for (const step of [refusal(429, { retry_after: 300 }), refusal(500)]) {
    fetch = network(t, step);
    await assert.rejects(send());
    assert.equal(fetch.mock.callCount(), 1);
    fetch.mock.restore();
  }
  // A message in another chat is not a receipt.
  network(t, () =>
    Response.json({
      ok: true,
      result: { message_id: 5, chat: { id: 43, type: "private" } },
    }),
  );
  await assert.rejects(send());
});

test("pictures are shown, everything else is a document", () => {
  const png = Buffer.from("89504e470d0a1a0a00", "hex");
  const jpeg = Buffer.from("ffd8ffe0", "hex");
  assert.equal(attachment("a.png", png).method, "sendPhoto");
  assert.equal(attachment("a.jpg", jpeg).file.type, "image/jpeg");
  // The name does not make a picture, and a huge one goes as a file.
  assert.equal(attachment("a.png", Buffer.from("text")).method, "sendDocument");
  const big = Buffer.concat([png, Buffer.alloc(11 * 1024 * 1024)]);
  assert.equal(attachment("a.png", big).method, "sendDocument");
  assert.throws(() => attachment("a.txt", Buffer.alloc(0)));
  assert.throws(() => attachment("../a.txt", Buffer.from("x")));
  assert.throws(() => attachment("a\n.txt", Buffer.from("x")));
});

test("an H.264 video plays in the chat in its own shape", async (t) => {
  const about = (options) => {
    const { method, file, ...rest } = attachment("a.mp4", mp4(options));
    return [method, file.type, ...Object.values(rest)];
  };
  const tall = ["sendVideo", "video/mp4", 1080, 1920, 19, true];
  assert.deepEqual(about(), tall);
  assert.deepEqual(about({ width: 1920, height: 1080, turned: true }), tall);
  assert.deepEqual(about({ moovLast: true }), tall.with(5, false));
  // Other codecs do not play everywhere, and a damaged file does not play.
  const plain = ["sendDocument", "application/octet-stream"];
  assert.deepEqual(about({ codec: "hvc1" }), plain);
  const broken = mp4().subarray(0, 120);
  assert.equal(attachment("a.mp4", broken).method, "sendDocument");
  assert.equal(attachment("a.mp4", Buffer.from("text")).method, "sendDocument");

  const fetch = network(t, () => Response.json({ ok: true, result: 1 }));
  const { method, ...media } = attachment("a.mp4", mp4());
  await botApi(token, signal)(method, { chat_id: 42, ...media });
  const { body } = fetch.mock.calls[0].arguments[1];
  assert.equal(body.get("video").name, "a.mp4");
  assert.equal(body.get("height"), "1920");
  assert.equal(body.get("supports_streaming"), "true");
});

test("a video brings its own preview, any other file goes without one", async (t) => {
  assert.equal(await still(new File([mp4()], "a.mp4"), signal), undefined);
  const make = spawnSync("ffmpeg", [
    ...["-v", "error", "-f", "lavfi", "-i", "testsrc=s=1080x1920:d=1:r=10"],
    ...["-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "frag_keyframe"],
    ...["-f", "mp4", "pipe:1"],
  ]);
  if (make.status !== 0) return t.skip("no ffmpeg");
  const thumbnail = await still(new File([make.stdout], "a.mp4"), signal);
  const bytes = Buffer.from(await thumbnail.arrayBuffer());
  assert.equal(bytes.toString("hex", 0, 3), "ffd8ff");
  const frame = bytes.indexOf(Buffer.from("ffc0", "hex"));
  assert.equal(bytes.readUInt16BE(frame + 5), 320);
  assert.equal(bytes.readUInt16BE(frame + 7), 180);

  const fetch = network(t, () => Response.json({ ok: true, result: 1 }));
  const file = new File(["x"], "a.mp4");
  await botApi(token, signal)("sendVideo", { chat_id: 42, file, thumbnail });
  const { body } = fetch.mock.calls[0].arguments[1];
  assert.equal(body.get("thumbnail").name, "still.jpg");
});

test("a silent video that became an animation has arrived", async () => {
  const receipt = { message_id: 7, chat: { id: 42, type: "private" } };
  const send = (extra) =>
    directMessages(
      async () => ({ ...receipt, ...extra }),
      42,
      signal,
    )("sendVideo", {});
  assert.equal(await send({ animation: { file_id: "f" } }), 7);
  await assert.rejects(send({}), /receipt/);
});

test("an upload keeps the link to its card", async (t) => {
  const fetch = network(t, () => Response.json({ ok: true, result: 1 }));
  await botApi(token, signal)("sendDocument", {
    chat_id: 42,
    file: new File(["x"], "a.txt"),
    reply_parameters: { message_id: 5 },
    disable_notification: true,
  });
  const { body, headers } = fetch.mock.calls[0].arguments[1];
  assert.equal(headers, undefined);
  assert.equal(body.get("chat_id"), "42");
  assert.equal(body.get("reply_parameters"), '{"message_id":5}');
  assert.equal(body.get("disable_notification"), "true");
  assert.equal(body.get("document").name, "a.txt");
});

test("a recording is downloaded once its size is known to be fine", async (t) => {
  const fetch = network(t, () => new Response("OggS"));
  const api = async () => ({ file_path: "voice/file_1.oga" });
  const get = (patch, from = api) =>
    recording(token, from, { file_id: "v", duration: 3, ...patch }, signal);
  assert.equal(await (await get()).text(), "OggS");
  await assert.rejects(get({ duration: 601 }));
  await assert.rejects(get({ file_size: 21 * 1024 * 1024 }));
  await assert.rejects(get({}, async () => ({ file_path: "../../secret" })));
  assert.equal(fetch.mock.callCount(), 1);
});

test("Markdown keeps its headings, styles, lists, quotes, code and tables", () => {
  const [{ blocks, skip_entity_detection }] = articles(
    "# Title\n\nText **bold** and [link](https://example.org/a)\n\n- [x] one\n- two\n\n> quote\n\n```ts\nlet a = 1;\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |",
  );
  assert.equal(skip_entity_detection, true);
  assert.deepEqual(
    blocks.map((b) => b.type),
    ["heading", "paragraph", "list", "blockquote", "pre", "table"],
  );
  const text = JSON.stringify(blocks);
  assert.match(text, /"type":"bold"/);
  assert.match(text, /"url":"https:\/\/example\.org\/a"/);
  assert.match(text, /"is_checked":true/);
});

test("a text cannot smuggle a dangerous link or raw HTML", () => {
  const raw =
    '[a](tg://user?id=1) [b](javascript:alert(1)) <img src="https://example.org/x">';
  const text = JSON.stringify(articles(raw));
  assert.doesNotMatch(text, /"type":"url"/);
  assert.match(textOf(articles(raw)[0]), /tg:\/\/user\?id=1.*<img src=/);
});

test("odd Markdown never gives an empty message", () => {
  for (const raw of ["---", "```\n```", "[a]: https://example.org"])
    assert.deepEqual(articles(raw), [literalArticle(raw)]);
  assert.equal(textOf(articles("  \n")[0]), "…");
});

test("keys and tokens are hidden, ordinary text is not", () => {
  for (const secret of [
    "sk-" + "a".repeat(24),
    "ghp_" + "a".repeat(36),
    "AKIA" + "A".repeat(16),
    token,
    "Bearer " + "a".repeat(24),
    "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----",
  ])
    assert.equal(hideCredentials("x " + secret + " y"), "x […] y");
  const text = "Release v1.2.3 at 12:30, commit 4f2a9c1, task-runner";
  assert.equal(hideCredentials(text), text);
});

test("quiet hours follow the owner's clock", () => {
  const at = (time) => Date.parse("2026-12-27T" + time + "Z");
  // Bangkok is seven hours ahead of UTC.
  for (const [time, quiet] of [
    ["15:59:00", false],
    ["16:00:00", true],
    ["20:00:00", true],
    ["01:59:00", true],
    ["02:00:00", false],
  ])
    assert.equal(isQuiet("23-9", "Asia/Bangkok", at(time)), quiet, time);
  assert.equal(isQuiet("1 - 6", "UTC", at("05:59:00")), true);
  assert.equal(isQuiet("1-6", "UTC", at("06:00:00")), false);
  assert.equal(isQuiet("", "UTC", at("03:00:00")), false);
  assert.equal(isQuiet("23-9", "Nowhere/City", at("03:00:00")), false);
});
