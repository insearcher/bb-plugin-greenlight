# Greenlight

Your agents work in BB while you are away, and sooner or later one of them needs a yes from you. Greenlight sends you the request in Telegram with two buttons. You press one, and the agent goes on.

![An answered request in BB](screenshots/task.jpg)

## How it works

1. An agent puts a request into a queue: a project in the official **Tasks** plugin of BB. The request says what the agent wants to do, what can go wrong and how to undo it. Files can come along.
2. Your bot sends you a card with the question, the beginning of the request, its files and the buttons **Yes** and **No**. **More** opens the full request in the same message. Pictures and MP4 videos are shown right in the chat. Install `ffmpeg` on the machine that runs BB to give large videos a preview.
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

## Give a project its own chat

Requests come to your own dialog with the bot. When you have several projects in BB, the requests of each can come to a group of their own, or to a topic in one group.

1. Add the bot to the group. It needs no admin rights, only the permission to send messages and files.
2. Send `/approvals@your_bot` there. In a group with topics, send it in the topic you want.
3. The bot lists your projects in your own dialog, so the group does not see them. Choose one. When some projects have sent requests already, the list shows these first, and **All projects** opens the rest.

From then on new requests from the threads of this project come to that place. The project is that of the threads that have written in the task, as BB knows it, and not what an agent says in the text. When threads of different projects have written there, the request comes to your dialog. So does everything else, and the cards that were there before stay there. To move a project, send the command in another chat. To disconnect it, use the settings page.

Before you choose, think of who is in the group and who may join it later. **Everybody there sees the text of the requests, their files, your answers and the address of your BB.** Only you can answer: the bot ignores the buttons, texts and voice messages of others. An anonymous message does not show who wrote it, so as an anonymous admin you cannot answer with text or voice.

When a card cannot get to the group, it comes to your dialog with a note. This happens when the bot was removed, or the topic was closed or deleted. Cards that wait in a group are checked every five minutes, and a card that has disappeared comes to your dialog too. So do messages about your answer that the group does not take. A group that becomes a supergroup stays connected.

Up to ten cards wait at once in your dialog and in each of these places. The next ones come when you have answered.

## How agents ask

A card is good when you understand it at a glance. So an agent sends a request with a command, and the command does not take a text that is too long:

```sh
bb tasks create --project OK --title 'Post the news' --description-file news.md
bb tasks comment OK-7 --body 'May I post the news to the channel? …'
bb greenlight ask OK-7
```

The comment is what you read first: one question of at most 160 characters in the first line, and at most 600 characters in all. The description is behind **More**. With `--option 'Garden' --option 'Station'` the buttons are the answers to choose from, and with `--todo` they are **Done** and **Skip**, for something that only you can do.

New sessions learn this by themselves, see **Tell agents about the queue** in the settings. A task that goes to In Review without the command comes to you too. Then the card shows the beginning of the description and the last question.

## See all projects in one group

The bot can also keep you up to date. In a group with topics every project gets a topic of its own, and you decide in Telegram which of them make a sound: mute what does not matter today, unmute it tomorrow.

1. Take a group, turn on topics, and make the bot an administrator with two rights: to manage topics and to pin messages.
2. Send `/projects@your_bot` there.
3. The bot asks you in your own dialog and tells how many people are in the group. Press **Connect**.

The bot makes the topics itself: one for each project that has worked within a week, and one for any other project when it has something to tell. In each of them you find:

- **A pinned card** with the state of the project: how many threads are working, what waits for you, which main threads have stopped with an error within a day, the latest result, and what is open on its board in Tasks. The bot changes this card in place, without a sound.
- **The results.** When a main thread of the project ends its turn, its last message comes here after half a minute. Threads started by other threads tell nothing, because their results go to the thread that has started them. A thread that stops with an error is reported after two minutes, unless BB has repaired it by then.

Every topic gets an emoji of its own. To choose another one, edit the topic in Telegram, or run `bb greenlight icon "Shop" 💰` in a terminal. The command knows only the emoji that Telegram offers for topics, and shows all of them when you ask for a different one.

A message makes no sound in the quiet hours, or when you have read it in BB already. The topic **Overview** shows the state of all projects in one message with links.

Approval requests stay in your dialog with the bot, or in the chat you have given to the project, so a muted topic does not hide one. If you would rather have them next to the results, turn on **Requests in the topics of the projects** in the settings. Then:

- A request comes to the topic of its project, and a project without a topic gets one. A project with a chat of its own keeps it.
- Requests from threads outside of a project, or from threads of different projects, come to one more topic, **Outside of projects**.
- A topic that you mute hides its requests too.
- If the topic is gone or the bot cannot write there, the request comes to your dialog with a note. Cards that are in your dialog already stay there and work.

A topic that you delete stays away. To get it back, send `/projects@your_bot` in the group again. To stop everything, use the settings page. The topics stay in Telegram then, and the bot goes on in them if you connect the same group again.

**Everybody in the group sees the names of your projects, what your agents report and the address of your BB.** Threads outside of a project do not appear there, except for their requests when you turn on the setting above.

## When a new thread takes over

Long work in BB often moves from one thread to the next. A request belongs to its task, so it survives that, and normally the answer goes to the thread that has asked last. If you keep the leading thread of a project pinned, the answer can follow the pin.

Greenlight sends the answer to the new thread when all of this is true:

- the thread that asked was pinned while its card was waiting, and is not pinned any more,
- exactly one other thread of the same project was pinned after the question.

The card then says that the thread has been replaced, and the old thread gets no notice. In every other case the thread that asked gets the answer, as before. This does not apply to threads outside of a project. A thread that takes over can always ask again in the task: then you get a new card, and the answer is its own.

## What agents are told

New sessions get a short rule: when to use the queue, how to write a request that makes sense on a phone, and what counts as your answer. If you reply with a question or a correction, the agent changes the request and asks again. The text is in [`lib/rules.ts`](lib/rules.ts). Threads that were open before the installation do not know the rule until BB starts their session again.

You can turn the rule off and describe the queue to your agents in your own words. Greenlight shows a task when all of this is true:

- it is in the project from the **Queue** setting,
- its status is **In Review**,
- the last comment comes from an agent.

## Share a bot with another plugin

Telegram gives the messages of a bot to one program only. If you have written a BB plugin with a bot of its own, Greenlight can use the same bot and the same chat:

1. Paste the key of that bot and turn on **Bot of another plugin**.
2. Let your plugin offer Greenlight the updates from your private chat and from groups, before it handles them itself:

   ```ts
   const { taken } = await bb.sdk.plugins.callRpc({
     pluginId: "greenlight",
     method: "receive",
     input: { update },
     outputSchema: z.object({ taken: z.boolean() }),
   });
   ```

When `taken` is true, the update belongs to Greenlight: a button on its card, a reply to its card, the command `/approvals` or `/projects`, or Start from the one-time link. Your plugin keeps receiving `message` and `callback_query` updates and handles the rest.

## Settings

| Setting                                | What it does                                                                                    |
| -------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Bot key                                | The key from @BotFather. BB keeps it as a secret                                                |
| Bot is on                              | Stops and starts the bot                                                                        |
| Language of the bot                    | English or Russian                                                                              |
| Bot of another plugin                  | Uses a bot that another plugin already works with, see above                                    |
| Queue                                  | The prefix of a project in Tasks, `OK` by default. The key of one task, like `OK-7`, works too  |
| Tell agents about the queue            | The rule for new sessions                                                                       |
| Quiet hours                            | Cards come without a sound at this time, `23-9` by default                                      |
| Requests in the topics of the projects | Off. For a group with all projects, see above                                                   |
| Time zone                              | For the quiet hours. When empty, the zone of the browser you connected the bot from             |
| BB address for the Open in BB button   | When empty, the address you connected the bot from. An address like `localhost` gives no button |

In a terminal, `bb greenlight status` shows the state, `bb greenlight setup` gives the link for the owner, `bb greenlight ask` sends a request, and `bb greenlight icon` changes the emoji of a topic. The state includes the projects with a chat of their own and the group with all projects.

## Good to know

In Telegram only you can answer, also in a group. The bot belongs to the person who pressed Start on the one-time link and ignores everybody else.

You approve what the agent has written: Greenlight folds a long text, but never rewrites it. If the agent changes the request, its files or its question after the card was sent, the old card stops working and a new one comes. A second press or a restart of BB does not send an answer twice.

If Telegram does not answer, the card is sent again until it arrives. If BB does not take your answer, the bot tells you and keeps the buttons.

## Limits

- Greenlight does not block anything. An agent that has access to a tool can use it without asking, so keep the permission modes of BB for things that must not happen.
- Permission prompts and questions that agents show in BB stay in BB.
- The bot has one owner, also in groups. Nobody else can answer for you.
- A project has one chat. Requests from threads outside of this project come to your dialog, even when they are about it.
- Telegram does not tell a bot that a topic was deleted, so a card that was in it can take five minutes to come back.
- The bot sends at most fifteen messages a minute to the group with all projects, because Telegram takes no more than twenty. When you connect it, the topics appear within a few minutes.
- What happens while BB or the plugin is not running comes later, if it is not older than twelve hours.
- The Tasks plugin has no public API for this yet, so Greenlight uses its internal calls. If an update of BB breaks them, the settings page says so, and the requests stay in BB. Checked with BB 0.52 and Tasks 0.1.2.

## Your data

The text and the files of a request go to Telegram, like any message to a bot. So do the results of your projects when you connect a group for them. Agents are told to keep secrets out of requests, and Greenlight hides what looks like a key in the text. It does not look inside files.

The machine that runs BB connects to Telegram itself, so BB needs no public address. Voice replies are recognised by the voice service you have chosen in BB. Greenlight has no server of its own and collects nothing. In its database it keeps the title of a request and the number of its card for 30 days, and the answers on its buttons, never the text. For a request from a pinned thread it also keeps which project that was, and for a project with its own chat the names and numbers of both. For the group with all projects it keeps the names of the projects, the numbers of the topics and one line with the latest result of each. The results themselves stay there only until Telegram takes them, for twelve hours at most. Your answer stays there only until BB takes it.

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
