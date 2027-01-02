import assert from "node:assert/strict";

// BB Tasks is simulated. The shapes and the rules of delivery are copied from
// BB Tasks 0.1.2 in bb 0.52.
export const owner = 42;

// What Telegram shows of a card, as plain text.
export function textOf(value) {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(textOf).join("");
  const { text, blocks, items, cells, summary } = value;
  if (summary)
    return "[" + textOf(summary) + "]\n" + blocks.map(textOf).join("\n");
  if (blocks) return blocks.map(textOf).join("\n");
  if (items) return items.map(textOf).join("\n");
  if (cells) return cells.flat().map(textOf).join(" ");
  return text === undefined ? "" : textOf(text);
}

// The smallest MP4 with the fields that describe the picture.
export function mp4({
  width = 1080,
  height = 1920,
  turned = false,
  codec = "avc1",
  moovLast = false,
} = {}) {
  const box = (type, ...parts) => {
    const body = Buffer.concat(parts);
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length + 8);
    head.write(type, 4, "latin1");
    return Buffer.concat([head, body]);
  };
  const words = (length, values) => {
    const b = Buffer.alloc(length);
    for (const [at, value] of Object.entries(values))
      b.writeInt32BE(value, Number(at));
    return b;
  };
  const one = 0x10000;
  const matrix = turned ? { 44: one, 52: -one } : { 40: one, 56: one };
  const track = (name, size) =>
    box(
      "trak",
      box(
        "tkhd",
        words(84, { ...matrix, 76: size[0] * one, 80: size[1] * one }),
      ),
      box(
        "mdia",
        box("minf", box("stbl", box("stsd", words(8, { 4: 1 }), box(name)))),
      ),
    );
  const moov = box(
    "moov",
    box("mvhd", words(100, { 12: 1000, 16: 19_067 })),
    ...[track("mp4a", [0, 0]), track(codec, [width, height])],
  );
  const parts = [moov, box("mdat", Buffer.alloc(16))];
  if (moovLast) parts.reverse();
  return Buffer.concat([box("ftyp", Buffer.from("isom")), ...parts]);
}

export function fakeTasks() {
  const tasks = new Map();
  const comments = [];
  const files = [];
  const bytes = new Map();
  const heard = [];
  const flags = {
    page: 5,
    plugins: [{ id: "tasks", enabled: true, status: "running" }],
  };
  const projects = [
    { id: "p0", prefix: "X", name: "Other" },
    { id: "p1", prefix: "OK", name: "Approvals" },
  ];
  let n = 0;
  const say = (taskId, kind, body, notifiedCount = 0) => {
    const c = {
      ...{ id: "c" + ++n, taskId, kind, body, notifiedCount },
      threadId: kind === "agent" ? "thr_a" : null,
      createdAt: new Date().toISOString(),
    };
    comments.push(c);
    return c;
  };
  const methods = {
    listProjects: () => ({ projects }),
    listTasks: ({ projectId, statuses, cursor = "0" }) => {
      const found = [...tasks.values()].filter(
        (x) => x.projectId === projectId && statuses.includes(x.status),
      );
      const end = Number(cursor) + flags.page;
      return {
        tasks: found.slice(Number(cursor), end),
        nextCursor: end < found.length ? String(end) : null,
      };
    },
    getTask: ({ taskId }) => ({ task: tasks.get(taskId) ?? null }),
    getTaskByKey: ({ taskKey }) => ({
      task: [...tasks.values()].find((x) => x.key === taskKey) ?? null,
    }),
    listComments: ({ taskId }) => ({
      comments: comments.filter((c) => c.taskId === taskId),
    }),
    listAttachments: ({ taskId, commentId }) => ({
      attachments: files.filter((f) =>
        taskId ? f.taskId === taskId : f.commentId === commentId,
      ),
    }),
    createComment: ({ taskId, body, notify }) => {
      // Only an answer that goes to another thread is saved without a notice.
      assert.equal(notify, !flags.handedOver);
      const c = say(taskId, "user", body);
      if (notify && !flags.deaf) {
        c.notifiedCount = 1;
        heard.push(tasks.get(taskId).key + ": " + body);
      }
      if (flags.lost) throw flags.lost;
      return { comment: { ...c, notifiedCount: 0 } };
    },
    updateTask: ({ taskId, status, authorName }) => {
      const task = tasks.get(taskId);
      say(taskId, "system", `Status changed to ${status} by ${authorName}`);
      return { task: Object.assign(task, { status }) };
    },
    createProject: ({ name, prefix, color }) => {
      const made = { id: "p" + ++n, name, prefix, color };
      projects.push(made);
      return { project: made };
    },
  };
  return {
    ...{ tasks, projects, comments, files, bytes, heard, flags, say },
    sdk: {
      list: async () => ({ plugins: flags.plugins }),
      callRpc: async ({ pluginId, method, input, outputSchema }) => {
        assert.equal(pluginId, "tasks");
        await flags.before?.(method);
        if (flags.down) throw Error("BB is down");
        return outputSchema.parse(structuredClone(methods[method](input)));
      },
    },
    async download(url) {
      assert.equal(
        url.pathname,
        "/api/v1/plugins/tasks/http/attachments/download",
      );
      const body = bytes.get(url.searchParams.get("attachmentId"));
      return new Response(body ?? "no", { status: body ? 200 : 404 });
    },
    // What an agent does by the rule of the queue.
    ask(key, patch) {
      const task = {
        ...{
          id: "t-" + key,
          projectId: "p1",
          key,
          title: "Post to the channel",
        },
        description: "## What\nPublish **the post**.",
        ...{ status: "in_review", priority: "none", ...patch },
      };
      tasks.set(task.id, task);
      say(task.id, "agent", "May I publish it?");
      say(task.id, "system", "Status changed to in_review by Agent");
      return task;
    },
    file(task, name, content, patch) {
      const body = Buffer.from(content);
      const file = {
        ...{ id: "f" + ++n, taskId: task.id, commentId: null, fileName: name },
        ...{ mime: "application/octet-stream", sizeBytes: body.length },
        ...patch,
      };
      files.push(file);
      bytes.set(file.id, body);
    },
  };
}
