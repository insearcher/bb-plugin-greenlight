import {
  cliCommand,
  defineCli,
  defineRpcContract,
  type BbPluginApi,
} from "@get-bb/plugin-sdk";
import { z } from "zod";
import { knownZone, quietPattern } from "./lib/quiet.ts";
import { agentRules } from "./lib/rules.ts";
import { greenlight, reachable } from "./lib/service.ts";
import { languages, states, statusLines, troubles } from "./lib/texts.ts";
import { isProject, queuePattern } from "./lib/tracker.ts";

const link = z.object({ url: z.string(), until: z.number() });
// The settings page of the plugin, see app.tsx.
export const rpcContract = defineRpcContract({
  setup: {
    input: z.null(),
    output: z.object({
      language: z.enum(languages),
      state: z.enum(states),
      bot: z.object({ name: z.string(), username: z.string() }).optional(),
      queue: z.string(),
      trouble: z.enum(troubles).optional(),
      open: z.number(),
      unsent: z.number(),
      rooms: z.array(
        z.object({
          project: z.string(),
          name: z.string(),
          title: z.string(),
          lost: z.boolean(),
        }),
      ),
      feed: z
        .object({
          ...{ title: z.string(), topics: z.number() },
          ...{ lost: z.boolean(), requests: z.boolean() },
        })
        .optional(),
      paired: z.boolean(),
      link: link.optional(),
    }),
  },
  invite: {
    input: z.object({
      zone: z.string().max(100),
      address: z.string().max(300),
    }),
    output: link.nullable(),
  },
  release: { input: z.null(), output: z.null() },
  createQueue: { input: z.null(), output: z.null() },
  // The requests of this project come to the owner's dialog again.
  disconnect: {
    input: z.object({ project: z.string() }),
    output: z.null(),
  },
  // The group with all projects gets no more news. Its topics stay there.
  stopFeed: { input: z.null(), output: z.null() },
  // For a plugin that shares its bot, see the README.
  receive: {
    input: z.object({ update: z.json() }),
    output: z.object({ taken: z.boolean() }),
  },
});

export default async function registerGreenlight(bb: BbPluginApi) {
  const settings = bb.settings.define({
    botToken: {
      type: "string",
      label: "Bot key",
      description:
        "Create a bot with @BotFather in Telegram and paste its key here. It looks like 123456:ABC… and stays on the machine that runs BB. Use a separate bot: two programs cannot share one.",
      secret: true,
    },
    enabled: {
      type: "boolean",
      label: "Bot is on",
      default: true,
    },
    sharedBot: {
      type: "boolean",
      label: "Bot of another plugin",
      description:
        "Turn this on only if another plugin in this BB already works with the bot and passes its messages to Greenlight. The README says how.",
      default: false,
    },
    language: {
      type: "select",
      label: "Language of the bot",
      options: [...languages],
      experimental_optionLabels: { en: "English", ru: "Русский" },
      default: "en",
    },
    queue: {
      type: "string",
      label: "Queue",
      description:
        "The prefix of a project in BB Tasks. Only its tasks with the status In Review come to Telegram.",
      experimental_schema: z
        .string()
        .trim()
        .regex(queuePattern, "A prefix like OK or a task key like OK-7"),
      default: "OK",
    },
    requestsInTopics: {
      type: "boolean",
      label: "Requests in the topics of the projects",
      description:
        "For a group with all projects. Requests come to the topic of their project there and not to your own dialog. Everybody in the group sees them, and only you can answer. A topic that you mute hides its requests too.",
      default: false,
    },
    agentRules: {
      type: "boolean",
      label: "Tell agents about the queue",
      description:
        "New sessions learn how to put a request into the queue and what counts as your answer.",
      default: true,
    },
    quietHours: {
      type: "string",
      label: "Quiet hours",
      description:
        "Cards come without a sound at this time, for example 23-9. Leave it empty to hear all of them.",
      experimental_schema: z
        .string()
        .trim()
        .regex(quietPattern, "Two hours like 23-9, or nothing"),
      default: "23-9",
    },
    timeZone: {
      type: "string",
      label: "Time zone",
      description:
        "For the quiet hours, for example Europe/Berlin. When empty, the zone of the browser you connected the bot from.",
      experimental_schema: z
        .string()
        .trim()
        .refine((s) => !s || knownZone(s), "A zone like Europe/Berlin"),
      default: "",
    },
    bbAddress: {
      type: "string",
      label: "BB address for the Open in BB button",
      description:
        "The address you open BB at on your phone, for example https://name.getbb.app. When empty, the address you connected the bot from.",
      experimental_schema: z
        .string()
        .trim()
        .refine(
          (s) => !s || !!reachable(s),
          "An address your phone can open, like https://name.getbb.app",
        ),
      default: "",
    },
  });
  let active = await settings.get();
  const queue = () => active.queue.trim().toUpperCase();
  const bot = greenlight(
    bb,
    () => ({
      enabled: active.enabled,
      shared: active.sharedBot,
      queue: queue(),
      language: languages.find((l) => l === active.language) ?? "en",
      quietHours: active.quietHours,
      timeZone: active.timeZone.trim(),
      topics: active.requestsInTopics,
      address:
        reachable(active.bbAddress.trim()) ??
        reachable(bb.server.experimental_appUrl ?? undefined),
    }),
    async () => (await settings.get()).botToken?.trim() || undefined,
  );
  settings.onChange((next, previous) => {
    active = next;
    if (
      next.botToken !== previous.botToken ||
      next.enabled !== previous.enabled ||
      next.sharedBot !== previous.sharedBot
    )
      bot.wake();
    else if (
      next.queue !== previous.queue ||
      next.requestsInTopics !== previous.requestsInTopics
    )
      bot.look();
  });

  bb.agents.configure(({ origin }) => ({
    tools: [],
    skills: [],
    instructions:
      active.agentRules &&
      bot.ready() &&
      isProject(queue()) &&
      origin.pluginId !== "side-chat"
        ? agentRules(queue())
        : undefined,
  }));

  bb.rpc.register(rpcContract, {
    setup() {
      const invited = bot.link();
      return {
        ...bot.status(),
        paired: bot.paired(),
        ...(invited && { link: invited }),
      };
    },
    invite: async (place) => (await bot.invite(place)) ?? null,
    async release() {
      await bot.release();
      return null;
    },
    receive: ({ update }) => ({ taken: bot.receive(update) }),
    async createQueue() {
      await bot.createQueue();
      return null;
    },
    async disconnect({ project }) {
      await bot.disconnect(project);
      return null;
    },
    async stopFeed() {
      await bot.stopFeed();
      return null;
    },
  });

  const lines = () => statusLines(bot.status()).join("\n") + "\n";
  bb.cli.register(
    defineCli({
      name: "greenlight",
      summary: "Approvals from BB Tasks in Telegram",
      commands: {
        status: cliCommand({
          summary: "Show the state of the bot and of the queue",
          run: () => ({ exitCode: 0, stdout: lines() }),
        }),
        ask: cliCommand({
          summary: "Send a task with a question to the user",
          description:
            "The last comment of the task is what the user reads first: a question in the first line, then what happens, what you recommend and the risk, in plain sentences. The description of the task is one tap away. Nothing is sent when the comment is too long for a card.",
          positionals: [
            { name: "key", required: true, description: "A key like OK-7" },
          ],
          options: {
            option: {
              type: "string",
              repeatable: true,
              description: "A button with this answer, instead of Yes and No",
            },
            todo: {
              type: "boolean",
              description:
                "The user has to do something. The buttons are Done and Skip",
            },
          },
          constraints: [{ kind: "at-most-one", options: ["option", "todo"] }],
          async run({ positionals: { key }, options: { option, todo } }) {
            const wrong = await bot
              .ask(key, {
                ...(todo && { todo }),
                ...(option?.length && { options: option.map((o) => o.trim()) }),
              })
              .catch(
                () => "BB Tasks does not answer. Ask the user in the thread.",
              );
            if (wrong) return { exitCode: 1, stderr: wrong + "\n" };
            const stdout = bot.ready()
              ? "The user will get the card in Telegram.\n"
              : "The task is in review. Telegram is not working now, so the user will see it in BB.\n";
            return { exitCode: 0, stdout };
          },
        }),
        icon: cliCommand({
          summary: "Give a topic in the group with all projects another emoji",
          positionals: [
            { name: "topic", required: true, description: "Its name" },
            { name: "emoji", required: true, description: "One emoji" },
          ],
          async run({ positionals: { topic, emoji } }) {
            const { trouble, all } = await bot.draw(topic, emoji);
            if (!trouble) return { exitCode: 0, stdout: `${emoji} ${topic}\n` };
            const why = {
              group: "No group is connected for all projects.",
              topic: "There is no topic with this name.",
              emoji: "Telegram has no such icon. It has " + all?.join(" "),
            };
            return { exitCode: 1, stderr: why[trouble] + "\n" };
          },
        }),
        setup: cliCommand({
          summary: "Get the one-time link that makes you the owner of the bot",
          async run() {
            const invited = await bot.invite();
            return invited
              ? {
                  exitCode: 0,
                  stdout:
                    "Open this link in your own Telegram and press Start. It works once, for 15 minutes. Whoever presses Start first becomes the owner of the bot, so do not share it.\n" +
                    invited.url +
                    "\n",
                }
              : { exitCode: 1, stderr: lines() };
          },
        }),
      },
    }),
  );
}
