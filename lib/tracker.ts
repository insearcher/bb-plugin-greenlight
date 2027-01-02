import { createHash } from "node:crypto";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { documentLimit } from "./telegram.ts";
import type { Form } from "./card.ts";
import type { Trouble } from "./texts.ts";

// The queue lives in the official Tasks plugin of BB. Its calls are not a
// published contract, so every answer is checked before use.
const taskSchema = z.object({
  id: z.string().min(1),
  key: z.string().min(1),
  title: z.string(),
  description: z.string(),
  status: z.string(),
});
const commentSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(["user", "agent", "system"]),
  body: z.string(),
  notifiedCount: z.int(),
  // The thread of the agent who wrote it.
  threadId: z.string().nullish(),
  createdAt: z.string().optional(),
});
const fileSchema = z.object({
  id: z.string().min(1),
  fileName: z.string(),
  sizeBytes: z.int(),
});
const oneTask = z.object({ task: taskSchema.nullable() });
const taskPage = z.object({
  tasks: z.array(taskSchema),
  nextCursor: z.string().nullable(),
});
const fileList = z.object({ attachments: z.array(fileSchema) });
const project = z.object({
  id: z.string(),
  prefix: z.string(),
  // The project in BB that this board belongs to.
  linkedBbProjectId: z.string().nullish(),
});
export type Task = z.infer<typeof taskSchema>;
export type TaskFile = z.infer<typeof fileSchema>;
export type Comment = z.infer<typeof commentSchema>;
// What the owner is asked to approve. The version changes with any part of it.
export type Request = {
  task: Task;
  question: Comment;
  // What the agent has chosen with `bb greenlight ask`.
  form?: Form;
  // The latest comment. BB Tasks sends the answer to its author.
  last: Comment;
  // Everything agents have written since the owner's last words.
  talk: Comment[];
  files: TaskFile[];
  version: string;
  // The threads of all agents who have written in the task.
  threads: (string | undefined)[];
};

export class QueueError extends Error {
  constructor(public trouble: Trouble) {
    super("Queue: " + trouble);
  }
}

// The prefix of a project in BB Tasks, or the key of a single task.
export const queuePattern = /^(?:[A-Z][A-Z0-9]{0,9}(?:-\d+)?)?$/i;
export const isProject = (queue: string) => !!queue && !queue.includes("-");

export type Tracker = ReturnType<typeof tracker>;
export function tracker(
  bb: BbPluginApi,
  signal?: AbortSignal,
  // The form of the request in this comment.
  formOf: (comment: string) => Form | undefined = () => undefined,
) {
  const call = <T>(
    method: string,
    input: Record<string, string | boolean | string[] | undefined>,
    outputSchema: z.ZodType<T>,
  ) =>
    bb.sdk.plugins.callRpc({
      pluginId: "tasks",
      method,
      input: JSON.parse(JSON.stringify(input)),
      outputSchema,
      signal,
    });
  const boards = async () =>
    (await call("listProjects", {}, z.object({ projects: z.array(project) })))
      .projects;
  const projectOf = async (prefix: string) =>
    (await boards()).find((p) => p.prefix === prefix);
  async function tasksOf(projectId: string, statuses: string[]) {
    const tasks: Task[] = [];
    let cursor: string | undefined;
    do {
      const page = await call(
        "listTasks",
        { projectId, statuses, cursor },
        taskPage,
      );
      tasks.push(...page.tasks);
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    return tasks;
  }
  const comments = async (taskId: string) =>
    (
      await call(
        "listComments",
        { taskId },
        z.object({ comments: z.array(commentSchema) }),
      )
    ).comments.filter((c) => c.kind !== "system");
  const attachments = async (
    input: { taskId: string } | { commentId: string },
  ) => (await call("listAttachments", input, fileList)).attachments;

  return {
    comments,
    // Tasks in review: the only ones that may wait for the owner.
    async queued(queue: string): Promise<Task[]> {
      if (!isProject(queue)) {
        const { task } = await call(
          "getTaskByKey",
          { taskKey: queue },
          oneTask,
        );
        if (!task) throw new QueueError("noQueue");
        return [task];
      }
      const found = await projectOf(queue);
      if (!found) throw new QueueError("noQueue");
      return tasksOf(found.id, ["in_review"]);
    },
    // What is open on the board of a project in BB, if it has one.
    async board(bbProject: string) {
      const found = (await boards()).filter(
        (p) => p.linkedBbProjectId === bbProject,
      );
      if (!found.length) return;
      const open = await Promise.all(
        found.map(({ id }) => tasksOf(id, ["in_progress", "todo"])),
      );
      const all = open.flat();
      const doing = all.filter((x) => x.status === "in_progress").length;
      return { doing, todo: all.length - doing };
    },
    // A task waits for the owner while it is in review and an agent has had
    // the last word. BB Tasks sends the answer to the author of that comment.
    async look(taskId: string): Promise<Request | undefined> {
      const { task } = await call("getTask", { taskId }, oneTask);
      if (task?.status !== "in_review") return;
      const all = await comments(taskId);
      const last = all.at(-1);
      if (last?.kind !== "agent") return;
      const talk = all.slice(all.findLastIndex((c) => c.kind !== "agent") + 1);
      // A note after a request with a form does not change it.
      const question = talk.findLast((c) => formOf(c.id)) ?? last;
      const form = formOf(question.id);
      const agents = all.filter((c) => c.kind === "agent");
      const threads = [...new Set(agents.map((c) => c.threadId ?? undefined))];
      const files = [
        ...(await attachments({ taskId })),
        ...(await attachments({ commentId: question.id })),
      ];
      const parts = [
        taskId,
        task.title,
        task.description,
        question.id,
        question.body,
        ...files.map((f) => f.id),
        ...(form ? [JSON.stringify(form)] : []),
      ];
      const version = createHash("sha256")
        .update(JSON.stringify(parts))
        .digest("hex");
      return { task, question, form, last, talk, files, version, threads };
    },
    taskOf: async (taskKey: string) =>
      (await call("getTaskByKey", { taskKey }, oneTask)).task,
    async submit(taskId: string) {
      const input = { taskId, status: "in_review", authorName: "Greenlight" };
      await call("updateTask", input, z.object({ task: taskSchema }));
    },
    // BB Tasks passes the answer on, unless somebody else does.
    answer: async (taskId: string, body: string, notify = true) =>
      (
        await call(
          "createComment",
          { taskId, body, notify },
          z.object({ comment: commentSchema }),
        )
      ).comment,
    // BB Tasks keeps files behind its own address on this machine.
    async read({ id, sizeBytes }: TaskFile, stop: AbortSignal) {
      if (sizeBytes > documentLimit) throw Error("Too large");
      const url = new URL(
        "/api/v1/plugins/tasks/http/attachments/download",
        bb.server.loopbackBaseUrl,
      );
      url.searchParams.set("attachmentId", id);
      const response = await fetch(url, {
        redirect: "error",
        signal: AbortSignal.any([stop, AbortSignal.timeout(30_000)]),
      });
      if (!response.ok) throw Error("No file");
      return Buffer.from(await response.arrayBuffer());
    },
    // The project for requests of all agents, unless it is there already.
    async create(prefix: string, name: string) {
      if (!isProject(prefix) || (await projectOf(prefix))) return;
      await call(
        "createProject",
        { name, prefix, color: "green" },
        z.object({ project }),
      );
    },
    // Why the queue cannot be read, in terms the owner can act on.
    async trouble(error: unknown): Promise<Trouble> {
      if (error instanceof QueueError) return error.trouble;
      const { plugins } = await bb.sdk.plugins
        .list({ signal })
        .catch(() => ({ plugins: undefined }));
      const tasks = plugins?.find((p) => p.id === "tasks");
      return !plugins || (tasks?.enabled && tasks.status === "running")
        ? "down"
        : "noTasks";
    },
  };
}
