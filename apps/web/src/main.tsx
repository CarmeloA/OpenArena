import { useEffect, useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowLeft,
  Settings2,
  History,
  Swords,
  Lightbulb,
  Compass,
  Shuffle,
  Moon,
  ChevronRight,
  X,
} from "lucide-react";
import type { Role, Entry } from "@openarena/strategy";
import { useArena, request } from "./api.js";
import { Settings, type Act } from "./settings.js";
import { Detail, List } from "./reports.js";
import { Logo, Illustration } from "./art.js";
import { liveJob, type Retry } from "./flow.js";
import { StrategyStep } from "./strategy-step.js";
import { Round } from "./round.js";
import "./style.css";
import "./compact.css";

type Step = "home" | "roles" | "turn" | "round" | "quiet";
type Panel = "history" | "settings";
function App() {
  const { state: s, error } = useArena();
  const [step, set] = useState<Step>("home"),
    [panel, view] = useState<Panel>(),
    [role, choose] = useState<Role>("author"),
    [retry, again] = useState<Retry>(),
    [tracked, track] = useState<string>(),
    [message, notify] = useState(""),
    [detail, show] = useState<Entry>(),
    [checking, check] = useState(false);
  const timer = useRef(0);
  function toast(t: string) {
    notify(t);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => notify(""), 4500);
  }
  const act: Act = (action, success) => {
    void action()
      .then(() => {
        if (success) toast(success);
      })
      .catch((e) => toast(e.message));
  };
  function open(r: Entry) {
    show(r);
    if (!r.read) act(() => request("read", { seq: r.seq }));
  }
  function turn(r: Role, replay?: Retry) {
    show(undefined);
    view(undefined);
    choose(r);
    again(replay);
    set("turn");
  }
  function back() {
    if (detail) show(undefined);
    else if (panel) view(undefined);
    else set(step === "turn" && !retry ? "roles" : "home");
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") back();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [step, panel]);
  const unread = s?.reports.filter((r) => !r.read).length ?? 0;
  useEffect(() => {
    document.title =
      (unread ? "(" + unread + ") " : "") +
      "OpenArena" +
      (s ? " · " + s.identity : "");
  }, [unread, s?.identity]);
  const active = s && liveJob(s.jobs);
  useEffect(() => {
    if (active?.phase === "waiting") {
      track(active.id);
      set("round");
      view(undefined);
      show(undefined);
    }
  }, [active?.id, active?.phase]);
  if (!s)
    return (
      <main className="gate">
        <Logo />
        <h1>OpenArena</h1>
        <p>{error || "连接本机服务…"}</p>
      </main>
    );
  const latest = active ?? s.jobs[0],
    job = s.jobs.find((j) => j.id === tracked);
  const pending = active ?? (latest?.phase === "queued" ? latest : undefined);
  const offline = !!(error || (s.room && !s.room.online));
  const history = () => view("history");
  function resume(id: string) {
    track(id);
    set("round");
  }
  const home = step === "home";
  return (
    <main className={"shell " + (panel ? "wide" : "")}>
      <article className="pocket">
        <div className="topline">
          {panel || !home ? (
            <button className="quiet" onClick={back}>
              <ArrowLeft />
              返回
            </button>
          ) : (
            <div className="word">
              <Logo />
              OpenArena
            </div>
          )}
          <div className="tools">
            <small title={s.room?.name ?? "本机"}>
              <i className={offline ? "down" : ""} />
              {offline ? "离线" : (s.room?.name ?? "本机")} · {s.identity}
            </small>
            {!panel && (
              <button
                className="quiet"
                aria-label="设置"
                onClick={() => view("settings")}
              >
                <Settings2 />
              </button>
            )}
          </div>
        </div>
        {offline && (
          <button className="warning" onClick={() => view("settings")}>
            连接中断，正在重试 · 查看设置
          </button>
        )}
        <div hidden={!!panel}>
          {home && (
            <section className="welcome center">
              <Illustration />
              <h1>限步迷局</h1>
              <p>你定策略，选手走迷宫。</p>
              <button
                className="primary big"
                disabled={!pending && (offline || s.busy)}
                onClick={() => (pending ? resume(pending.id) : set("roles"))}
              >
                <Swords />
                {pending ? "返回本局" : s.busy ? "本机任务进行中" : "开始匹配"}
              </button>
            </section>
          )}
          {step === "roles" && (
            <section className="roles center stack">
              <h1>这局怎么打？</h1>
              <div className="pair">
                <button onClick={() => turn("author")} disabled={checking}>
                  <Lightbulb />
                  <b>出题</b>
                  <small>设计迷局</small>
                </button>
                <button disabled={checking} onClick={() => turn("solver")}>
                  <Compass />
                  <b>解题</b>
                  <small>挑战对手</small>
                </button>
              </div>
              <button
                className="quiet"
                disabled={checking}
                onClick={() => {
                  check(true);
                  act(async () => {
                    try {
                      const result = await request<{ role: Role }>("match");
                      turn(result.role);
                    } finally {
                      check(false);
                    }
                  });
                }}
              >
                <Shuffle />
                {checking ? "查看题池…" : "帮我选"}
              </button>
            </section>
          )}
          {step === "turn" && (
            <StrategyStep
              key={role + (retry?.r.seq ?? "")}
              s={s}
              role={role}
              retry={retry}
              act={act}
              settings={() => view("settings")}
              track={resume}
            />
          )}
          {step === "round" &&
            (job ? (
              <Round
                key={job.id}
                s={s}
                job={job}
                act={act}
                open={open}
                author={() => turn("author")}
                history={history}
                work={() => set("quiet")}
                again={() => set("roles")}
              />
            ) : (
              <p className="center">正在同步…</p>
            ))}
          {step === "quiet" && (
            <section className="round stack center">
              <Moon />
              <h2>已收起本局</h2>
              <p>可以关闭此页，保留本机服务即可。</p>
              <button className="textButton" onClick={() => set("round")}>
                返回本局
                <ChevronRight />
              </button>
            </section>
          )}
          {(home || step === "quiet") && (
            <button className="archive" onClick={history}>
              <History />
              战报{unread > 0 && <em>{unread}</em>}
            </button>
          )}
        </div>
        {panel === "history" && <List s={s} open={open} all />}
        {panel === "settings" && <Settings s={s} act={act} />}
      </article>
      {detail && (
        <Detail
          s={s}
          r={detail}
          close={() => show(undefined)}
          retry={(job, r, change) => turn(r.role, { job, r, change })}
        />
      )}
      {message && (
        <div role="status" className="toast">
          {message}
          <button
            className="quiet"
            aria-label="关闭"
            onClick={() => notify("")}
          >
            <X />
          </button>
        </div>
      )}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
