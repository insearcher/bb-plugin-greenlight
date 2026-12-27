import { randomBytes } from "node:crypto";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import type { Api } from "./telegram.ts";

// Who owns the bot. It is learned during the setup and kept in BB's storage.
// The key itself is a secret setting of the plugin.
const positive = z.int().positive();
const bindingSchema = z.strictObject({
  botId: positive,
  ownerId: positive,
  offset: positive,
  pairedAt: positive,
});
export type Binding = z.infer<typeof bindingSchema>;
const placeSchema = z.object({ zone: z.string(), address: z.string() });
// What the browser of the owner tells during the setup.
export type Place = z.infer<typeof placeSchema>;
const profile = z.object({
  id: positive,
  first_name: z.string().default(""),
  username: z.string().regex(/^[A-Za-z0-9_]+$/),
});
export type Bot = { id: number; username: string; name: string };

export async function whoami(api: Api): Promise<Bot> {
  const me = profile.parse(await api("getMe"));
  const name = me.first_name
    .replace(/[\p{C}\p{Zl}\p{Zp}\s]+/gu, " ")
    .trim()
    .slice(0, 64);
  return { id: me.id, username: me.username, name: name || me.username };
}

const keys = { binding: "binding", place: "place", offset: "offset" };
export type Memory = ReturnType<typeof memory>;
export function memory({ storage: { kv } }: BbPluginApi) {
  return {
    async binding(botId: number | undefined) {
      const saved = bindingSchema.safeParse(await kv.get(keys.binding)).data;
      return saved?.botId === botId ? saved : undefined;
    },
    async pair(binding: Binding) {
      await kv.set(keys.offset, binding.offset);
      await kv.set(keys.binding, binding);
    },
    forget: () => kv.delete(keys.binding),
    offset: async () => positive.parse(await kv.get(keys.offset)),
    advance: (offset: number) => kv.set(keys.offset, offset),
    place: async () => placeSchema.safeParse(await kv.get(keys.place)).data,
    settle: (place: Place) => kv.set(keys.place, place),
  };
}

const inviteLife = 15 * 60_000;
const start = z.object({
  update_id: z.int().nonnegative(),
  message: z
    .object({
      from: z.object({ id: positive, is_bot: z.literal(false) }),
      chat: z.object({ id: positive, type: z.literal("private") }),
      text: z.string(),
      sender_chat: z.never().optional(),
      forward_origin: z.never().optional(),
      via_bot: z.never().optional(),
      business_connection_id: z.never().optional(),
    })
    .optional()
    .catch(undefined),
});

// The bot learns its owner from a one-time link. BB shows it only to its own
// user, and whoever presses Start on it within 15 minutes owns the bot.
export type Pairing = ReturnType<typeof pairing>;
export function pairing(now: () => number = Date.now) {
  let bot: Bot | undefined;
  let invite: { secret: string; until: number } | undefined;
  let changed = Promise.withResolvers<void>();
  const open = () => (invite && invite.until > now() ? invite : undefined);
  let found = Promise.withResolvers<Binding>();
  // The first own Start with the current secret, and nothing else.
  function accept(raw: unknown): Binding | undefined {
    const update = start.safeParse(raw).data;
    const m = update?.message;
    const current = open();
    if (
      !bot ||
      !current ||
      !m ||
      m.chat.id !== m.from.id ||
      m.text !== "/start " + current.secret
    )
      return;
    invite = undefined;
    return {
      botId: bot.id,
      ownerId: m.from.id,
      offset: update.update_id + 1,
      pairedAt: Math.floor(now() / 1000),
    };
  }
  return {
    // The current link, if there is one.
    get link() {
      const current = bot && open();
      return (
        current && {
          url: "https://t.me/" + bot!.username + "?start=" + current.secret,
          until: current.until,
        }
      );
    },
    // Nothing when the bot is not waiting for an owner.
    invite() {
      if (!bot) return;
      invite = {
        secret: randomBytes(18).toString("base64url"),
        until: now() + inviteLife,
      };
      changed.resolve();
      return this.link;
    },
    // An update that another plugin has received for this bot.
    offer(raw: unknown) {
      const binding = accept(raw);
      if (binding) found.resolve(binding);
      return !!binding;
    },
    // Without an API to ask, the updates come through offer().
    async run(
      api: Api | undefined,
      me: Bot,
      signal: AbortSignal,
    ): Promise<Binding> {
      bot = me;
      try {
        if (!api) {
          found = Promise.withResolvers();
          const stop = () => found.reject(signal.reason);
          if (signal.aborted) stop();
          signal.addEventListener("abort", stop, { once: true });
          return await found.promise.finally(() =>
            signal.removeEventListener("abort", stop),
          );
        }
        let offset: number | undefined;
        for (;;) {
          signal.throwIfAborted();
          const current = open();
          if (!current) {
            changed = Promise.withResolvers();
            const stopped = Promise.withResolvers<void>();
            const stop = () => stopped.resolve();
            signal.addEventListener("abort", stop, { once: true });
            await Promise.race([changed.promise, stopped.promise]);
            signal.removeEventListener("abort", stop);
            continue;
          }
          const batch = z
            .array(z.looseObject({ update_id: z.int().nonnegative() }))
            .parse(
              await api("getUpdates", {
                offset,
                limit: 100,
                timeout: 10,
                allowed_updates: ["message"],
              }),
            );
          for (const update of batch) {
            offset = update.update_id + 1;
            const binding = accept(update);
            if (binding) return binding;
          }
        }
      } finally {
        bot = undefined;
      }
    },
  };
}
