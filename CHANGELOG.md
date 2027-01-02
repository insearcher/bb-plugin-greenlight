# Changelog

## 0.5.0

In the group with all projects every new topic gets an emoji of its own, so you find it in the list at a glance. `bb greenlight icon "Shop" 💰` gives a topic another one. Topics that are there already keep what they have until you change it.

## 0.4.0

With the new setting **Requests in the topics of the projects**, approval requests come to the group with all projects, each to the topic of its project, and no longer to your own dialog. Requests from threads outside of a project get a topic of their own. A project with a chat of its own keeps it, and without the setting nothing changes.

## 0.3.0

All projects can report to one group with topics. Send `/projects@your_bot` there, and the bot makes a topic for every live project: a pinned card with its state, and below it the results of its main threads. One more topic shows the state of all. Mute and unmute them in Telegram as you like. Approval requests stay where they are.

Without such a group nothing changes.

## 0.2.1

- The list of projects for a group is short: it begins with the projects that have sent requests before, and **All projects** opens the rest.
- When a pinned thread asks and another thread of the project is pinned in its place, your answer goes to the new one.

## 0.2.0

A project can have its own chat: its requests come to a group or to a topic, and everything else stays in your dialog with the bot. Send `/approvals@your_bot` in the group and choose the project. Only you can answer there. If the bot cannot write to the group, or a card disappears with its topic, the request comes to your dialog.

Without a connected project nothing changes.

## 0.1.1

MP4 videos of a request play right in the chat instead of arriving as files to download. With `ffmpeg` on the machine that runs BB, large ones also get a preview.

## 0.1.0

The first release: approval requests from BB Tasks as Telegram cards with Yes and No, answers by text or voice, files, quiet hours, a rule for agents, English and Russian.
