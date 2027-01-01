import type { BbPluginApi } from "@get-bb/plugin-sdk";

const page = 200;
// Long work goes from one thread to the next. The one that leads a project is
// pinned in BB, so an answer can follow the pin. Anything less certain than
// that leaves the answer with the thread that asked.
export function handover(bb: BbPluginApi, signal: AbortSignal) {
  return {
    // The project this thread leads now.
    async leads(threadId: string): Promise<string | undefined> {
      try {
        const thread = await bb.sdk.threads.get({ threadId, signal });
        return thread.pinnedAt ? thread.projectId : undefined;
      } catch {
        signal.throwIfAborted();
      }
    },
    // The only thread that was pinned in the project after the question, when
    // the one that asked is not pinned any more.
    async successor(
      project: string,
      asker: string,
      askedAt: string | undefined,
    ): Promise<string | undefined> {
      const asked = Date.parse(askedAt ?? "");
      if (Number.isNaN(asked)) return;
      try {
        // Threads outside of a project have nothing to do with each other. BB
        // leaves them out of this list.
        const projects = await bb.sdk.projects.list({ signal });
        if (!projects.some((p) => p.id === project)) return;
        const later: string[] = [];
        for (let offset = 0; ; offset += page) {
          const threads = await bb.sdk.threads.list({
            ...{ projectId: project, archived: false, hasParent: false },
            ...{ limit: page, offset, signal },
          });
          for (const { id, pinnedAt } of threads) {
            if (!pinnedAt) continue;
            if (id === asker) return;
            if (pinnedAt > asked) later.push(id);
          }
          if (threads.length < page) break;
        }
        return later.length === 1 ? later[0] : undefined;
      } catch {
        signal.throwIfAborted();
      }
    },
    // What BB Tasks itself would say, and why it comes to this thread.
    async tell(threadId: string, key: string, answer: string) {
      const text = `New comment on task ${key} from You: ${answer}

Another thread of this project asked for this. You have taken its place as the pinned thread, so the answer comes to you. Read the whole task before you act: bb tasks show ${key} --json. If this is not your work, do nothing and say so in a comment.`;
      try {
        await bb.sdk.threads.send({
          threadId,
          input: [{ type: "text", text, mentions: [] }],
          mode: "steer-if-active",
        });
        return true;
      } catch {
        signal.throwIfAborted();
        bb.log.warn("An answer did not reach the thread that has taken over.");
        return false;
      }
    },
  };
}
