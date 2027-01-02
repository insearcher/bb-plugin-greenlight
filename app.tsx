import { useCallback, useEffect, useState, type ReactNode } from "react";
import { definePluginApp, useRpc } from "@get-bb/plugin-sdk/app";
import type { z } from "zod";
import { feedLine, roomLine, statusLines, texts } from "./lib/texts";
import type { rpcContract } from "./server";

type Setup = z.infer<(typeof rpcContract)["setup"]["output"]>;
const refresh = 3000;

function Action({
  children,
  label,
  onClick,
}: {
  children: ReactNode;
  // For a screen reader, when the same button is there more than once.
  label?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="inline-flex h-8 cursor-pointer items-center rounded-md border border-input px-3 text-xs font-medium hover:bg-state-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      {children}
    </button>
  );
}

// The step the owner is on: the key, the one-time link, or a working bot.
function Connection() {
  const rpc = useRpc<typeof rpcContract>();
  const [setup, setSetup] = useState<Setup>();
  const [problem, setProblem] = useState<"silent" | "failed">();
  const [sure, setSure] = useState(false);
  const all = texts[setup?.language ?? "en"];
  const t = all.page;

  const load = useCallback(async () => {
    try {
      setSetup(await rpc.call("setup"));
      setProblem((now) => (now === "silent" ? undefined : now));
    } catch {
      setProblem("silent");
    }
  }, [rpc]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), refresh);
    return () => clearInterval(timer);
  }, [load]);
  async function run(work: () => Promise<unknown>) {
    setProblem(undefined);
    try {
      await work();
      await load();
    } catch {
      setProblem("failed");
    }
  }
  const invite = () =>
    rpc.call("invite", {
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      address: window.location.origin,
    });

  const { bot, link, state, trouble } = setup ?? {};
  return (
    <div className="space-y-3 rounded-lg border border-border bg-card px-4 py-3.5 text-sm">
      {!setup ? (
        !problem && <p className="text-subtle-foreground">{t.loading}</p>
      ) : state === "pairing" && bot ? (
        <>
          <p>{t.found(bot.name, bot.username)}</p>
          {link ? (
            <>
              <p>
                <a
                  href={link.url}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium underline underline-offset-4"
                >
                  {t.openBot(bot.username)}
                </a>{" "}
                {t.pressStart}
              </p>
              <p className="text-xs text-subtle-foreground">
                {t.expires(
                  new Date(link.until).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  }),
                )}
              </p>
            </>
          ) : (
            <Action onClick={() => void run(invite)}>{t.getLink}</Action>
          )}
        </>
      ) : (
        <>
          {statusLines({ ...setup, rooms: [], feed: undefined }).map(
            (line, i) => (
              <p key={i} className={i ? "text-xs text-subtle-foreground" : ""}>
                {line}
              </p>
            ),
          )}
          {trouble === "noQueue" && !setup.queue.includes("-") && (
            <Action onClick={() => void run(() => rpc.call("createQueue"))}>
              {t.createQueue}
            </Action>
          )}
          {setup.paired && state === "running" && bot && (
            <div className="space-y-2 border-t border-border pt-3">
              <p className="font-medium">{t.roomsTitle}</p>
              <p className="text-xs text-subtle-foreground">
                {all.rooms.howTo(bot.username)}
              </p>
              {setup.rooms.map((room) => (
                <div
                  key={room.project}
                  className="flex items-center justify-between gap-2"
                >
                  <p className={room.lost ? "text-destructive-text" : ""}>
                    {roomLine(all, room)}
                  </p>
                  <Action
                    label={t.disconnect + ": " + room.name}
                    onClick={() =>
                      void run(() =>
                        rpc.call("disconnect", { project: room.project }),
                      )
                    }
                  >
                    {t.disconnect}
                  </Action>
                </div>
              ))}
            </div>
          )}
          {setup.paired && state === "running" && bot && (
            <div className="space-y-2 border-t border-border pt-3">
              <p className="font-medium">{t.feedTitle}</p>
              {setup.feed ? (
                <div className="flex items-center justify-between gap-2">
                  <p className={setup.feed.lost ? "text-destructive-text" : ""}>
                    {feedLine(all, setup.feed)}
                  </p>
                  <Action
                    label={t.disconnect + ": " + t.feedTitle}
                    onClick={() => void run(() => rpc.call("stopFeed"))}
                  >
                    {t.disconnect}
                  </Action>
                </div>
              ) : (
                <p className="text-xs text-subtle-foreground">
                  {all.feed.howTo(bot.username)}
                </p>
              )}
            </div>
          )}
          {setup.paired &&
            (sure ? (
              <div className="space-y-2">
                <p className="text-xs">{t.releaseNote}</p>
                <div className="flex gap-2">
                  <Action
                    onClick={() => {
                      setSure(false);
                      void run(() => rpc.call("release"));
                    }}
                  >
                    {t.releaseYes}
                  </Action>
                  <Action onClick={() => setSure(false)}>{t.releaseNo}</Action>
                </div>
              </div>
            ) : (
              <Action onClick={() => setSure(true)}>{t.release}</Action>
            ))}
        </>
      )}
      {problem && (
        <p role="alert" className="text-xs text-destructive-text">
          {t[problem]}
        </p>
      )}
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.settingsSection({
    id: "connection",
    title: "Connection",
    description: "The state of the bot and the link for its owner.",
    component: Connection,
  });
});
