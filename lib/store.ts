import { randomBytes } from "node:crypto";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

const positive = z.int().positive();
const formSchema = z.object({
  todo: z.boolean().optional(),
  options: z.array(z.string()).optional(),
});
const contentSchema = z.object({
  task: z.string(),
  // The key and the title of the task, to name it on a closed card.
  name: z.string(),
  card: positive.optional(),
  // The group of the card. Without it the card is in the owner's dialog.
  place: z
    .object({ chat: z.int().negative(), topic: positive.optional() })
    .optional(),
  // Groups that may have a copy of the card.
  chats: z.array(z.int().negative()).optional(),
  // The card has vanished from its group, the next one goes to the dialog.
  home: z.boolean().optional(),
  // The project that the asking thread has led while the card was waiting.
  lead: z.string().optional(),
  // The buttons of the card.
  form: formSchema.optional(),
  // How the card looks, see card.ts.
  look: z.int().optional(),
  // How many times the card may have been sent.
  tries: z.int().nonnegative().optional(),
  // Messages with the files of the request. A reply to them is an answer too.
  files: z.array(positive).optional(),
  // The owner's answer until BB takes it.
  answer: z.string().optional(),
});
type Content = z.infer<typeof contentSchema>;
export type RowState = "wait" | "shown" | "sending" | "closed";
export type Row = Content & {
  id: string;
  request: string;
  due: number;
  state: RowState;
};
const recordLife = 30 * 24 * 3600_000;

function database(bb: BbPluginApi) {
  const db = bb.storage.database();
  bb.storage.migrate(db, [
    "CREATE TABLE requests(id TEXT PRIMARY KEY, request TEXT UNIQUE NOT NULL, due INTEGER NOT NULL, state TEXT NOT NULL, payload TEXT NOT NULL)",
    "CREATE TABLE news(id INTEGER PRIMARY KEY, thread TEXT NOT NULL, project TEXT NOT NULL, title TEXT NOT NULL, failed INTEGER NOT NULL, at INTEGER NOT NULL, due INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, told INTEGER NOT NULL DEFAULT 0, text TEXT)",
    "CREATE TABLE forms(comment TEXT PRIMARY KEY, form TEXT NOT NULL)",
  ]);
  return db;
}

// Cards by the version of their request. Never the text of the request.
export type Store = ReturnType<typeof store>;
export function store(bb: BbPluginApi) {
  const db = database(bb);
  const insert = db.prepare(
    "INSERT INTO requests(id,request,due,state,payload) VALUES(?,?,?,'wait',?)",
  );
  const byId = db.prepare("SELECT * FROM requests WHERE id=?");
  const byRequest = db.prepare("SELECT * FROM requests WHERE request=?");
  const byState = db.prepare(
    "SELECT * FROM requests WHERE state=? ORDER BY due, rowid",
  );
  const update = db.prepare(
    "UPDATE requests SET due=?, state=?, payload=? WHERE id=?",
  );
  const purge = db.prepare(
    "DELETE FROM requests WHERE state='closed' AND due<?",
  );
  const row = (value: unknown): Row | undefined => {
    if (!value) return;
    const { payload, ...known } = value as Omit<Row, keyof Content> & {
      payload: string;
    };
    return { ...known, ...contentSchema.parse(JSON.parse(payload)) };
  };
  const save = ({ id, request: _, due, state, ...content }: Row) =>
    void update.run(due, state, JSON.stringify(content), id);
  return {
    // An agent may withdraw a request and make the same one again.
    add(request: string, content: { task: string; name: string }) {
      const known = row(byRequest.get(request));
      const due = Date.now();
      if (!known)
        insert.run(
          randomBytes(12).toString("hex"),
          request,
          due,
          JSON.stringify(content),
        );
      else if (known.state === "closed")
        save({ id: known.id, request, due, state: "wait", ...content });
    },
    get: (id: string) => row(byId.get(id)),
    in: (state: RowState) => byState.all(state).flatMap((x) => row(x) ?? []),
    save,
    purge: () => void purge.run(Date.now() - recordLife),
    clear: () =>
      void db.exec("DELETE FROM requests; DELETE FROM news; DELETE FROM forms"),
  };
}

// What an agent has chosen for the card of the question in this comment.
export function forms(bb: BbPluginApi) {
  const db = database(bb);
  const find = db.prepare("SELECT form FROM forms WHERE comment=?");
  const put = db.prepare("INSERT OR REPLACE INTO forms VALUES(?,?)");
  return {
    get(comment: string) {
      const found = find.get(comment) as { form: string } | undefined;
      return found && formSchema.parse(JSON.parse(found.form));
    },
    set: (comment: string, form: z.infer<typeof formSchema>) =>
      void put.run(comment, JSON.stringify(form)),
  };
}

const newsSchema = z.object({
  id: z.int(),
  thread: z.string(),
  project: z.string(),
  title: z.string(),
  failed: z.int().transform(Boolean),
  at: z.int(),
  due: z.int(),
  tries: z.int(),
  text: z.string(),
});
export type News = z.infer<typeof newsSchema>;
const newsLife = 12 * 3600_000;
// What the threads of the projects have said, until Telegram takes it. Then the
// text goes, and only the time stays, so that nothing is told twice.
export function news(bb: BbPluginApi) {
  const db = database(bb);
  const insert = db.prepare(
    "INSERT INTO news(thread,project,title,failed,at,due,text) VALUES(?,?,?,?,?,?,?)",
  );
  const due = db.prepare(
    "SELECT * FROM news WHERE text IS NOT NULL AND due<=? ORDER BY at, id",
  );
  const last = db.prepare("SELECT max(at) AS at FROM news WHERE thread=?");
  const done = db.prepare("UPDATE news SET text=NULL, told=? WHERE id=?");
  const again = db.prepare("UPDATE news SET due=?, tries=tries+? WHERE id=?");
  const late = db.prepare("UPDATE news SET text=NULL WHERE at<?");
  const old = db.prepare("DELETE FROM news WHERE at<?");
  const repeated = db.prepare(
    "UPDATE news SET text=NULL WHERE thread=? AND failed=1",
  );
  const latest = db.prepare(
    "SELECT failed FROM news WHERE thread=? AND id<? AND (told=1 OR failed=0) ORDER BY id DESC LIMIT 1",
  );
  return {
    // A thread that fails again and again has one failure to tell.
    add(n: Omit<News, "id" | "tries">) {
      if (n.failed) repeated.run(n.thread);
      insert.run(
        ...[n.thread, n.project, n.title, Number(n.failed), n.at, n.due],
        n.text,
      );
    },
    // The owner knows that this thread has failed, and nothing else has come
    // since then.
    knownFailure: ({ thread, id }: News) =>
      z.object({ failed: z.literal(1) }).safeParse(latest.get(thread, id))
        .success,
    due: () => due.all(Date.now()).map((x) => newsSchema.parse(x)),
    // When this thread has said something for the last time.
    last: (thread: string) =>
      z.object({ at: z.int().nullable() }).parse(last.get(thread)).at ?? 0,
    done: (id: number, told = false) => void done.run(Number(told), id),
    again: (id: number, due: number, tried = true) =>
      void again.run(due, Number(tried), id),
    purge() {
      late.run(Date.now() - newsLife);
      old.run(Date.now() - 2 * newsLife);
    },
    clear: () => void db.prepare("DELETE FROM news").run(),
  };
}
