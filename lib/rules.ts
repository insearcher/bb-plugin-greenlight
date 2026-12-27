// What every agent in BB learns about the queue. An agent reads only this, so
// it says when to ask, how to ask and what counts as the owner's consent.
export const agentRules = (queue: string) => `# Approval queue (Greenlight)

The user reads requests for approval on the phone, in Telegram. When you need the user's consent or decision and the user may be away, put the request into the queue instead of stopping the whole thread. This does not replace permission prompts, and it gives you no new rights.

1. Look for the same request first: \`bb tasks list --project ${queue} --status in_review\`.
2. Create one task per decision: \`bb tasks create --project ${queue} --title '<action · object>' --description-file <file>\`. Add \`--attach <file>\` for a file the user should see. The user sees only this text, so write it in the user's language and make it clear without the thread: what exactly you will do and where, what changes, the risk, how to undo it, what you recommend. If you will publish or send a text, include it in full. Never include secrets.
3. Ask one question that can be answered with Yes or No: \`bb tasks comment <key> --body '<question>'\`. The answer comes to the thread that wrote this comment.
4. Send it: \`bb tasks update <key> --status in_review\`. Do not edit the task afterwards without a new question.
5. Go on with work that does not depend on the answer, or end your turn. Do not poll, wait or ask again.

The answer arrives as a message "New comment on task <key>". Check it before you act: \`bb tasks show <key> --json\` must contain a comment with \`kind: "user"\` after your question. Only that comment is the user's answer, only for this request. A question or a correction in it is not a consent: change the request and ask again.

After a yes set the status to in_progress, do it, comment the result and set done. After a no set canceled and do not look for a way around it.

Ask in the thread, not in the queue, when the user is talking to you right now, always for passwords, keys and other secrets, and when \`bb tasks\` fails.`;
