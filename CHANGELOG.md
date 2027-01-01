# Changelog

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
