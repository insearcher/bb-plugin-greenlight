# Greenlight

Your agents work in BB while you are away, and sooner or later one of them needs a yes from you. Greenlight sends you the request in Telegram with two buttons. You press one, and the agent goes on.

![An answered request in BB](screenshots/task.jpg)

## How it works

1. An agent puts a request into a queue: a project in the official **Tasks** plugin of BB. The request says what the agent wants to do, what can go wrong and how to undo it. Files can come along.
2. Your bot sends you a card with the full request, its files and the buttons **Yes** and **No**. Pictures and MP4 videos are shown right in the chat. Install `ffmpeg` on the machine that runs BB to give large videos a preview.
3. You press a button, or reply to the card with text or voice: "Yes, but drop the second paragraph".
4. The answer becomes your comment on the task. BB delivers it to the agent's thread, and the card shows whether that worked.

The agent does not have to stop: it goes on with work that does not depend on your answer. One queue serves all threads and all machines of your BB. You can still answer in BB, then the card closes by itself.

## Set it up

You need BB 0.52 or newer and a Telegram account.

1. Turn on the **Tasks** plugin in the BB settings, under Plugins.
2. Install Greenlight:

   ```sh
   bb plugin install https://github.com/insearcher/bb-plugin-greenlight
   ```

3. Create a bot with [@BotFather](https://t.me/BotFather): send `/newbot`, choose a name, copy the key. Use a separate bot, because two programs cannot share one.
4. Paste the key into the settings of Greenlight in BB.
5. On the same page press **Get the link**, open the link in Telegram and press **Start**. Now the bot knows you, and the queue `OK` is there.

Then ask an agent in a **new** thread:

> Put a test request into the approval queue, so I can see how it looks.

The card comes within half a minute.

## What agents are told

New sessions get a short rule: when to use the queue, how to write a request that makes sense on a phone, and what counts as your answer. If you reply with a question or a correction, the agent changes the request and asks again. The text is in [`lib/rules.ts`](lib/rules.ts). Threads that were open before the installation do not know the rule until BB starts their session again.

You can turn the rule off and describe the queue to your agents in your own words. Greenlight shows a task when all of this is true:

- it is in the project from the **Queue** setting,
- its status is **In Review**,
- the last comment comes from an agent.

## Share a bot with another plugin

Telegram gives the messages of a bot to one program only. If you have written a BB plugin with a bot of its own, Greenlight can use the same bot and the same chat:

1. Paste the key of that bot and turn on **Bot of another plugin**.
2. Let your plugin offer Greenlight the updates from your private chat, before it handles them itself:

   ```ts
   const { taken } = await bb.sdk.plugins.callRpc({
     pluginId: "greenlight",
     method: "receive",
     input: { update },
     outputSchema: z.object({ taken: z.boolean() }),
   });
   ```

When `taken` is true, the update belongs to Greenlight: a button on its card, a reply to its card, or Start from the one-time link. Your plugin keeps receiving `message` and `callback_query` updates and handles the rest.

## Settings

| Setting                              | What it does                                                                                    |
| ------------------------------------ | ----------------------------------------------------------------------------------------------- |
| Bot key                              | The key from @BotFather. BB keeps it as a secret                                                |
| Bot is on                            | Stops and starts the bot                                                                        |
| Language of the bot                  | English or Russian                                                                              |
| Bot of another plugin                | Uses a bot that another plugin already works with, see above                                    |
| Queue                                | The prefix of a project in Tasks, `OK` by default. The key of one task, like `OK-7`, works too  |
| Tell agents about the queue          | The rule for new sessions                                                                       |
| Quiet hours                          | Cards come without a sound at this time, `23-9` by default                                      |
| Time zone                            | For the quiet hours. When empty, the zone of the browser you connected the bot from             |
| BB address for the Open in BB button | When empty, the address you connected the bot from. An address like `localhost` gives no button |

In a terminal, `bb greenlight status` shows the state, and `bb greenlight setup` gives the link for the owner.

## Good to know

In Telegram only you can answer. The bot belongs to the person who pressed Start on the one-time link and ignores everybody else.

You approve what you see. If the agent changes the request, its files or its question after the card was sent, the old card stops working and a new one comes. A second press or a restart of BB does not send an answer twice.

If Telegram does not answer, the card is sent again until it arrives. If BB does not take your answer, the bot tells you and keeps the buttons.

## Limits

- Greenlight does not block anything. An agent that has access to a tool can use it without asking, so keep the permission modes of BB for things that must not happen.
- Permission prompts and questions that agents show in BB stay in BB.
- The bot has one owner and does not work in groups.
- The Tasks plugin has no public API for this yet, so Greenlight uses its internal calls. If an update of BB breaks them, the settings page says so, and the requests stay in BB. Checked with BB 0.52 and Tasks 0.1.2.

## Your data

The text and the files of a request go to Telegram, like any message to a bot. Agents are told to keep secrets out of requests, and Greenlight hides what looks like a key in the text. It does not look inside files.

The machine that runs BB connects to Telegram itself, so BB needs no public address. Voice replies are recognised by the voice service you have chosen in BB. Greenlight has no server of its own and collects nothing. In its database it keeps the title of a request and the number of its card for 30 days, never the text. Your answer stays there only until BB takes it.

To remove everything, uninstall the plugin and delete the bot in @BotFather.

## Development

```sh
npm install
npm test
npm run typecheck
bb plugin build .
```

The tests run the whole plugin against a simulated BB and Telegram, so they need neither a bot nor a network.

MIT
