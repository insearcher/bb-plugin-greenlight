import { z } from "zod";
import type { Api } from "./telegram.ts";

// Topics that are not projects.
export const overviewIcon = "👀";
export const outsideIcon = "📁";
// For the topics of projects, one after another. Each is easy to tell from the
// others in a list, and none of them looks like an alarm.
const spare = [
  ...["💡", "💎", "🦄", "🚗", "🎨", "⚡️", "🏆", "📚", "🎮", "🔭", "🍓"],
  ...["✈️", "🎵", "🏔", "🤖", "🛒", "⚽️", "👑", "🧪", "🎩", "🏠", "☕️"],
];

const stickers = z.array(
  z.object({
    emoji: z.string().optional(),
    custom_emoji_id: z.string().optional(),
  }),
);
// The same emoji may come with or without the sign for a coloured picture.
const plain = (emoji: string) => emoji.replace(/\uFE0F/g, "").trim();

// Pictures for topics. Telegram has a fixed set of them for bots.
export function icons(api: Api) {
  let all: Map<string, { emoji: string; id: string }> | undefined;
  return {
    async list() {
      if (!all) {
        const found = stickers.parse(await api("getForumTopicIconStickers"));
        all = new Map(
          found.flatMap(({ emoji, custom_emoji_id: id }) =>
            emoji && id ? [[plain(emoji), { emoji, id }]] : [],
          ),
        );
      }
      return all;
    },
    async find(emoji: string) {
      return (await this.list()).get(plain(emoji));
    },
    // The first one that Telegram has and no other topic has.
    async next(used: string[]) {
      const all = await this.list();
      const taken = new Set(used.map(plain));
      return spare.find((x) => all.has(plain(x)) && !taken.has(plain(x)));
    },
  };
}
