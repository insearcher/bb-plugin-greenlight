import { randomBytes } from "node:crypto";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

const positive = z.int().positive();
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

// Cards by the version of their request. Never the text of the request.
export type Store = ReturnType<typeof store>;
export function store(bb: BbPluginApi) {
  const db = bb.storage.database();
  bb.storage.migrate(db, [
    "CREATE TABLE requests(id TEXT PRIMARY KEY, request TEXT UNIQUE NOT NULL, due INTEGER NOT NULL, state TEXT NOT NULL, payload TEXT NOT NULL)",
  ]);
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
    clear: () => void db.prepare("DELETE FROM requests").run(),
  };
}
