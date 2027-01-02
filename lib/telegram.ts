import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";

export type Api = (
  method: string,
  body?: Record<string, unknown>,
) => Promise<unknown>;

// Keep Telegram descriptions and request bodies out of the error. Code 0 means
// that Telegram has not answered: the request may have arrived.
export class BotError extends Error {
  constructor(
    public code: number,
    public delay = 0,
    // The new ID of a group that has become a supergroup.
    public moved?: number,
    public reason?: Reason,
  ) {
    super("Telegram API " + code);
  }
  get same() {
    return this.reason === "same";
  }
}
// The few failures that mean something of their own: an edit that changes
// nothing, a message or a topic that is not there any more, a group that is
// closed to the bot, and a request that has never left this machine.
type Reason = "same" | "missing" | "gone" | "denied" | "unsent";
function reasonOf(code: number, text = ""): Reason | undefined {
  if (/\bmessage is not modified\b|TOPIC_NOT_MODIFIED/.test(text))
    return "same";
  if (/message to edit not found|MESSAGE_ID_INVALID/i.test(text))
    return "missing";
  if (/message thread not found|TOPIC_(?:DELETED|ID_INVALID)/i.test(text))
    return "gone";
  if (
    code === 403 ||
    /chat not found|not enough rights|(?:no|need administrator) rights|not a (?:forum|member)|access the chat|ADMIN_REQUIRED|WRITE_FORBIDDEN/i.test(
      text,
    )
  )
    return "denied";
}
export const failureCode = (error: unknown) =>
  error instanceof BotError && error.code ? String(error.code) : "no answer";
// Telegram has said no, and the same request will not do better. Without an
// answer or after a flood limit the message may still get there.
export const refused = (error: unknown): error is BotError =>
  error instanceof BotError && [400, 403, 404].includes(error.code);

// Node allows an address with an IPv6 variant only 250 ms to connect, so one
// lost packet fails the whole request. Until a connection is open nothing has
// left the machine, and repeating such a request cannot do anything twice.
// After that only a request that changes nothing may be repeated.
type Failure = { syscall?: string; errors?: Failure[] };
const neverSent = (error: TypeError) => {
  const cause = error.cause as Failure | undefined;
  return (cause?.errors ?? [cause]).every((a) => a?.syscall === "connect");
};
export async function request(
  url: string,
  init: RequestInit,
  changesNothing = false,
) {
  for (const pause of [100, 300, 900])
    try {
      return await fetch(url, init);
    } catch (error) {
      if (init.signal?.aborted || !(error instanceof TypeError)) throw error;
      if (!changesNothing && !neverSent(error)) throw error;
      await sleep(pause, undefined, { signal: init.signal ?? undefined });
    }
  return fetch(url, init);
}

// The number before the colon is the bot's own ID.
export const botOf = (token: string | undefined) =>
  Number(/^(\d{5,16}):[\w-]{25,}$/.exec(token ?? "")?.[1]) || undefined;

const base = "https://api.telegram.org/";
const envelope = z.object({
  ok: z.boolean(),
  result: z.unknown().optional(),
  description: z.string().optional(),
  parameters: z
    .object({
      retry_after: z.number().optional(),
      migrate_to_chat_id: z.int().optional(),
    })
    .optional(),
});
export function botApi(token: string, signal: AbortSignal): Api {
  return async (method, body = {}) => {
    const form = body.file instanceof File ? upload(method, body) : undefined;
    const timeout = AbortSignal.timeout(
      form ? 60_000 : method === "getUpdates" ? 35_000 : 12_000,
    );
    // Never pass on fetch errors, addresses, Telegram's own descriptions or
    // raw answers: the address contains the key.
    const response = await request(
      base + "bot" + token + "/" + method,
      {
        method: "POST",
        headers: form ? undefined : { "content-type": "application/json" },
        body: form ?? JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.any([signal, timeout]),
      },
      /^get(?!Updates$)/.test(method),
    ).catch((error) => {
      const unsent = error instanceof TypeError && neverSent(error);
      throw new BotError(0, 0, undefined, unsent ? "unsent" : undefined);
    });
    const data = envelope.safeParse(
      await response.json().catch(() => undefined),
    ).data;
    if (response.ok && !data) throw new BotError(0);
    if (!response.ok || !data?.ok)
      throw new BotError(
        response.status,
        data?.parameters?.retry_after,
        data?.parameters?.migrate_to_chat_id,
        reasonOf(response.status, data?.description),
      );
    return data.result;
  };
}

const positive = z.int().positive();
const slowdown = z.object({ code: z.literal(429), delay: positive });
// Only an explicit rejection with a short pause is safe to repeat. After a
// network failure the message may be in the chat already.
export async function floodWait<T>(
  signal: AbortSignal,
  longest: number,
  allowed: () => boolean,
  send: () => Promise<T>,
) {
  signal.throwIfAborted();
  try {
    return await send();
  } catch (error) {
    const wait = slowdown.safeParse(error).data;
    if (!wait || wait.delay > longest) throw error;
    await sleep(wait.delay * 1000, undefined, { signal });
    if (!allowed()) throw error;
    return send();
  }
}

const file = z.object({ file_id: z.string().min(1) });
const receipt = z.object({
  message_id: positive,
  chat: z.object({
    id: z.int(),
    type: z.enum(["private", "group", "supergroup"]),
  }),
  photo: z.array(file).min(1).optional(),
  video: file.optional(),
  animation: file.optional(),
  document: file.optional(),
});
// A dialog, a group or one topic of a group.
export type Place = { chat: number; topic?: number };
// A confirmed message in this place. After a pause it may not be wanted there
// any more.
export const messages =
  (
    api: Api,
    { chat, topic }: Place,
    signal: AbortSignal,
    allowed = () => true,
  ) =>
  async (method: string, body: Record<string, unknown>) => {
    const place = {
      chat_id: chat,
      ...(topic && method.startsWith("send") && { message_thread_id: topic }),
    };
    const sent = receipt.parse(
      // A group takes only twenty messages a minute, so it asks for more time.
      await floodWait(signal, chat < 0 ? 60 : 30, allowed, () =>
        api(method, { ...place, ...body }),
      ),
    );
    if (
      sent.chat.id !== chat ||
      (method === "sendPhoto" && !sent.photo) ||
      // Telegram may turn a video without sound into an animation.
      (method === "sendVideo" &&
        !(sent.video ?? sent.animation ?? sent.document)) ||
      (method === "sendDocument" && !sent.document)
    )
      throw Error("Unexpected receipt");
    return sent.message_id;
  };
// Telegram may dislike the address of this BB or something in the text. Then
// the next, simpler version of the same message goes out.
export async function firstAccepted<T>(
  send: (body: Record<string, unknown>) => Promise<T>,
  [body, ...others]: Record<string, unknown>[],
): Promise<T> {
  try {
    return await send(body);
  } catch (error) {
    const plain = error instanceof BotError && error.code === 400;
    if (!others.length || !plain || error.moved || error.reason) throw error;
    return firstAccepted(send, others);
  }
}
export const directMessages = (api: Api, person: number, signal: AbortSignal) =>
  messages(api, { chat: person }, signal);

export const photoLimit = 10 * 1024 * 1024;
export const documentLimit = 50 * 1024 * 1024;
const fileName = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[^/\\\p{C}\p{Zl}\p{Zp}]+$/u);
const fields: Record<string, string> = {
  sendPhoto: "photo",
  sendVideo: "video",
};
function upload(method: string, body: Record<string, unknown>) {
  const form = new FormData();
  for (const [key, value] of Object.entries(body))
    if (key === "file") form.set(fields[method] ?? "document", value as File);
    else if (value instanceof File) form.set(key, value);
    else
      form.set(
        key,
        typeof value === "object" ? JSON.stringify(value) : String(value),
      );
  return form;
}
const startsWith = (bytes: Buffer, ...hex: string[]) =>
  hex.some((h) => bytes.subarray(0, h.length / 2).toString("hex") === h);

function* boxes(bytes: Buffer) {
  for (let at = 0; at + 8 <= bytes.length;) {
    let size = bytes.readUInt32BE(at);
    let head = 8;
    if (size === 1) {
      size = Number(bytes.readBigUInt64BE(at + 8));
      head = 16;
    } else if (size === 0) size = bytes.length - at;
    if (size < head || at + size > bytes.length) throw Error("Broken box");
    yield {
      type: bytes.toString("latin1", at + 4, at + 8),
      body: bytes.subarray(at + head, at + size),
    };
    at += size;
  }
}
const inside = (bytes: Buffer, ...path: string[]) =>
  path.reduce<Buffer | undefined>(
    (b, type) => b && [...boxes(b)].find((x) => x.type === type)?.body,
    bytes,
  );
// H.264 in MP4 plays in every Telegram app. The app shows it in the right
// shape and starts it before the whole file has arrived only if it is told so.
function mp4(bytes: Buffer) {
  if (bytes.toString("latin1", 4, 8) !== "ftyp") return;
  try {
    const top = [...boxes(bytes)];
    const order = top.map((x) => x.type);
    const moov = top.find((x) => x.type === "moov")!.body;
    for (const { type, body } of boxes(moov)) {
      if (type !== "trak") continue;
      const codecs = inside(body, "mdia", "minf", "stbl", "stsd");
      if (!codecs || [...boxes(codecs.subarray(8))][0]?.type !== "avc1")
        continue;
      const track = inside(body, "tkhd")!;
      const end = track.length;
      const size = [end - 8, end - 4].map((at) => track.readUInt32BE(at) >> 16);
      // A phone keeps the picture lying on its side and adds a quarter turn.
      if (!track.readInt32BE(end - 44)) size.reverse();
      const [width, height] = size;
      const time = inside(moov, "mvhd")!;
      const seconds = time[0]
        ? Number(time.readBigUInt64BE(24)) / time.readUInt32BE(20)
        : time.readUInt32BE(16) / time.readUInt32BE(12);
      if (!width || !height || !Number.isFinite(seconds)) return;
      return {
        width,
        height,
        duration: Math.round(seconds),
        supports_streaming: order.indexOf("moov") < order.indexOf("mdat"),
      };
    }
  } catch {
    // A damaged file is still a document.
  }
}

// Pictures and videos are shown in the chat, anything else is a document to
// open.
export function attachment(name: string, bytes: Buffer) {
  fileName.parse(name);
  if (!bytes.length || bytes.length > documentLimit) throw Error("File size");
  const type = startsWith(bytes, "89504e470d0a1a0a")
    ? "image/png"
    : startsWith(bytes, "ffd8ff")
      ? "image/jpeg"
      : undefined;
  const photo = type && bytes.length <= photoLimit;
  const video = mp4(bytes);
  if (video)
    return {
      method: "sendVideo",
      file: new File([new Uint8Array(bytes)], name, { type: "video/mp4" }),
      ...video,
    };
  return {
    method: photo ? "sendPhoto" : "sendDocument",
    file: new File([new Uint8Array(bytes)], name, {
      type: photo ? type : "application/octet-stream",
    }),
  };
}

// Voice messages are recognised by the voice service the owner has set up in
// BB. The recording goes nowhere else.
export const voice = z.object({
  file_id: z.string().min(1),
  duration: z.int().nonnegative(),
  file_size: z.int().nonnegative().optional(),
});
const voiceLimit = 20 * 1024 * 1024;
export async function recording(
  token: string,
  api: Api,
  item: z.infer<typeof voice>,
  signal: AbortSignal,
) {
  if (item.duration > 600 || (item.file_size ?? 0) > voiceLimit)
    throw Error("Voice limit");
  const { file_path } = z
    .object({ file_path: z.string().regex(/^[\w-]+\/[\w-]+\.\w+$/) })
    .parse(await api("getFile", { file_id: item.file_id }));
  const response = await request(
    base + "file/bot" + token + "/" + file_path,
    {
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
    },
    true,
  ).catch(() => undefined);
  if (!response?.ok) throw new BotError(response?.status ?? 0);
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > voiceLimit) throw Error("Voice limit");
  return new File([bytes], "voice.ogg", { type: "audio/ogg" });
}
