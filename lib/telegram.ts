import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";

export type Api = (
  method: string,
  body?: Record<string, unknown>,
) => Promise<unknown>;

// Keep Telegram descriptions, chat IDs and request bodies out of the error.
// Code 0 means that Telegram has not answered: the request may have arrived.
export class BotError extends Error {
  constructor(
    public code: number,
    public delay = 0,
  ) {
    super("Telegram API " + code);
  }
}
export const failureCode = (error: unknown) =>
  error instanceof BotError && error.code ? String(error.code) : "no answer";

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
  parameters: z.object({ retry_after: z.number().optional() }).optional(),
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
    ).catch(() => undefined);
    if (!response) throw new BotError(0);
    const data = envelope.safeParse(
      await response.json().catch(() => undefined),
    ).data;
    if (response.ok && !data) throw new BotError(0);
    if (!response.ok || !data?.ok)
      throw new BotError(response.status, data?.parameters?.retry_after);
    return data.result;
  };
}

const positive = z.int().positive();
const slowdown = z.object({ code: z.literal(429), delay: positive.max(30) });
// Only an explicit rejection with a short pause is safe to repeat. After a
// network failure the message may be in the chat already.
async function floodWait<T>(signal: AbortSignal, send: () => Promise<T>) {
  signal.throwIfAborted();
  try {
    return await send();
  } catch (error) {
    const wait = slowdown.safeParse(error).data;
    if (!wait) throw error;
    await sleep(wait.delay * 1000, undefined, { signal });
    return send();
  }
}

const file = z.object({ file_id: z.string().min(1) });
const receipt = z.object({
  message_id: positive,
  chat: z.object({ id: z.int(), type: z.literal("private") }),
  photo: z.array(file).min(1).optional(),
  document: file.optional(),
});
// A confirmed message in one person's own dialog with the bot.
export const directMessages =
  (api: Api, person: number, signal: AbortSignal) =>
  async (method: string, body: Record<string, unknown>) => {
    const sent = receipt.parse(
      await floodWait(signal, () => api(method, { chat_id: person, ...body })),
    );
    if (
      sent.chat.id !== person ||
      (method === "sendPhoto" && !sent.photo) ||
      (method === "sendDocument" && !sent.document)
    )
      throw Error("Unexpected receipt");
    return sent.message_id;
  };

export const photoLimit = 10 * 1024 * 1024;
export const documentLimit = 50 * 1024 * 1024;
const fileName = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[^/\\\p{C}\p{Zl}\p{Zp}]+$/u);
function upload(method: string, body: Record<string, unknown>) {
  const form = new FormData();
  for (const [key, value] of Object.entries(body))
    if (key === "file")
      form.set(method === "sendPhoto" ? "photo" : "document", value as File);
    else
      form.set(
        key,
        typeof value === "object" ? JSON.stringify(value) : String(value),
      );
  return form;
}
const startsWith = (bytes: Buffer, ...hex: string[]) =>
  hex.some((h) => bytes.subarray(0, h.length / 2).toString("hex") === h);
// A picture is shown in the chat, anything else is a document to open.
export function attachment(name: string, bytes: Buffer) {
  fileName.parse(name);
  if (!bytes.length || bytes.length > documentLimit) throw Error("File size");
  const type = startsWith(bytes, "89504e470d0a1a0a")
    ? "image/png"
    : startsWith(bytes, "ffd8ff")
      ? "image/jpeg"
      : undefined;
  const photo = type && bytes.length <= photoLimit;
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
