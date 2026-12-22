import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowRight,
  Bot,
  Box,
  Check,
  ChevronDown,
  Clock3,
  Compass,
  Crosshair,
  Gamepad2,
  History,
  Lightbulb,
  Plus,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Swords,
  X,
  Zap,
} from "lucide-react";
import {
  emptyInstruction,
  type Entry,
  type Job,
  type Role,
  type State,
} from "@openarena/strategy";
import { request, useArena } from "./api.js";
import { Settings, Options, Constraints, type Act } from "./settings.js";
import {
  Board,
  Detail,
  List,
  phases,
  explain,
  ownJob,
  outcomes,
} from "./reports.js";
import { Illustration, Logo } from "./art.js";
import "./style.css";

const tabs = [
  ["arena", "竞技场", Gamepad2],
  ["history", "战报", History],
  ["settings", "选手与策略", SlidersHorizontal],
] as const;
const modes = [
  ["quick", "快速挑战", Zap],
  ["author", "出题", Plus],
  ["solver", "解题", Crosshair],
] as const;
type Mode = (typeof modes)[number][0];
type Page = (typeof tabs)[number][0];
type Retry = { job: Job; r: Entry; change: boolean };
function Visual({ job }: { job: Job | undefined }) {
  return (
    <div className="scene">
      <div className="sceneTop">
        <div className="eyebrow">
          <span /> MAZE.V1
        </div>
        <h1>限步迷局</h1>
        <p>在有限步数内，找到通往终点的路。</p>
      </div>
      {job?.challenge ? (
        <div className="live">
          <Board view={job.challenge} />
        </div>
      ) : (
        <Illustration />
      )}
      <div className="sceneFoot">
        <span>
          <Box />
          宽高 4–8 格
        </span>
        <span>
          <Clock3 />
          45 秒解题
        </span>
        <span>
          <Swords />
          异步对战
        </span>
      </div>
    </div>
  );
}
function Countdown({ deadline }: { deadline: number }) {
  const [now, set] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => set(Date.now()), 250);
    return () => clearInterval(id);
  }, []);
  return <b>{Math.max(0, Math.ceil((deadline - now) / 1000))} 秒</b>;
}
function Launch({
  s,
  act,
  settings,
  retry,
  clear,
  open,
  history,
}: {
  s: State;
  act: Act;
  settings: () => void;
  retry: Retry | undefined;
  clear: () => void;
  open: (r: Entry) => void;
  history: () => void;
}) {
  const [mode, setMode] = useState<Mode>(
    retry?.r.role ?? (s.identity === "A" ? "author" : "quick"),
  );
  const role: Role = mode === "author" ? "author" : "solver";
  const [selected, pick] = useState<string | undefined>(
    retry?.change ? "follow" : retry?.job.snapshot.profile.id,
  );
  const selectedId = selected ?? s.choices[role] ?? s.choices.default;
  const profile = s.profiles.find((p) => p.id === selectedId);
  const [note, change] = useState(
    () =>
      retry?.job.snapshot.guide.layers.find((l) => l.source === "turn") ??
      emptyInstruction(),
  );
  const instruction = { text: note.text, level: note.level, hard: note.hard };
  const [advanced, expand] = useState(false),
    [manual, wait] = useState(false),
    [consent, authorize] = useState(false);
  useEffect(() => authorize(false), [profile?.id, profile?.version]);
  const [extra, supplement] = useState("");
  const [jobId, track] = useState<string>();
  const [closed, dismiss] = useState<string>();
  const [sending, send] = useState(false);
  const latest = s.jobs[0];
  const active =
    latest &&
    !["failed", "cancelled", "published", "settled", "queued"].includes(
      latest.phase,
    )
      ? latest
      : undefined;
  const observed =
    active ??
    (latest && latest.id !== closed && (!retry || jobId === latest.id)
      ? latest
      : undefined);
  const report =
    observed && s.reports.find((r) => ownJob(s, r)?.id === observed.id);
  const practice =
    retry && retry.r.role === "solver"
      ? (retry.job.snapshot.practiceOf ?? retry.r.attemptId)
      : undefined;
  const author = role === "author";
  function choose(m: Mode) {
    if (retry) clear();
    setMode(m);
    pick(undefined);
    change(emptyInstruction());
    authorize(false);
    wait(false);
    dismiss(latest?.id);
  }
  function start() {
    if (!profile) return;
    send(true);
    act(async () => {
      try {
        const result = await request<{ id: string }>("jobs", {
          role,
          profileId: profile.id,
          profileVersion: profile.version,
          note: instruction,
          manual: !author && manual,
          practiceOf: practice,
          consent,
        });
        track(result.id);
        supplement("");
        authorize(false);
        if (s.choices[role] !== profile.id)
          await request("choices", { ...s.choices, [role]: profile.id });
      } finally {
        send(false);
      }
    });
  }
  return (
    <div className="duo panel">
      <Visual
        job={active ?? (observed?.phase === "published" ? observed : undefined)}
      />
      <section className="launch stack">
        <div className="heading">
          <h2>{practice ? "原题练习" : "发起挑战"}</h2>
          <button className="quiet" onClick={settings}>
            <Settings2 />
            配置
          </button>
        </div>
        {practice ? (
          <div className="notice">
            练习将保留首轮成绩。
            <button className="textButton" onClick={clear}>
              退出练习
            </button>
          </div>
        ) : (
          <div className="modes">
            {modes.map(([m, title, Icon]) => (
              <button
                disabled={!!active}
                className={mode === m ? "chosen" : ""}
                key={m}
                onClick={() => choose(m)}
              >
                <Icon />
                {title}
              </button>
            ))}
          </div>
        )}
        {active ? (
          <div className="run stack">
            <h2>
              <span className="pulse" />
              {phases[active.phase]}
            </h2>
            <small>
              {active.snapshot.profile.name} ·{" "}
              {active.snapshot.profile.kind === "http" ? "模型 API" : "模拟"}{" "}
              {active.deadline && <Countdown deadline={active.deadline} />}
            </small>
            {active.phase === "waiting" ? (
              <>
                <textarea
                  placeholder="看完题面后补一句指导…"
                  value={extra}
                  maxLength={400}
                  onChange={(e) => supplement(e.target.value)}
                />
                <button
                  className="primary"
                  onClick={() =>
                    act(() =>
                      request("control", { id: active.id, text: extra }),
                    )
                  }
                >
                  立即解题
                </button>
              </>
            ) : (
              <p>
                后台正在运行，可以关闭网页。开始后的新指导仅用于下一次练习。
              </p>
            )}
            <button
              className="secondary"
              onClick={() => act(() => request("control", { id: active.id }))}
            >
              {active.attemptId ? "放弃本次挑战" : "取消任务"}
            </button>
          </div>
        ) : (
          <>
            {observed && (
              <div className={"notice " + (observed.error ? "warn" : "")}>
                <div>
                  <b>
                    {report
                      ? (report.mode === "practice" ? "练习 · " : "首轮 · ") +
                        (report.role === "author" ? "对方" : "") +
                        outcomes[report.outcome]
                      : phases[observed.phase]}
                  </b>
                  <small>
                    {observed.error ??
                      (report
                        ? explain(report)
                        : observed.phase === "queued"
                          ? "已保存答案，截止前自动重传。以裁判结算为准。"
                          : "可用另一身份解题。")}
                  </small>
                  {report && (
                    <button className="textButton" onClick={() => open(report)}>
                      查看战报 <ArrowRight />
                    </button>
                  )}
                  {observed.code === "EMPTY_POOL" && (
                    <div className="actions">
                      <button
                        className="textButton"
                        onClick={() => choose("author")}
                      >
                        转为出题
                      </button>
                      <button className="textButton" onClick={history}>
                        从战报练习
                      </button>
                    </div>
                  )}
                </div>
                <button
                  className="quiet"
                  aria-label="收起"
                  onClick={() => dismiss(observed.id)}
                >
                  <X />
                </button>
              </div>
            )}
            <div className="field">
              <label htmlFor="player">{author ? "出题" : "解题"}选手</label>
              <div className="selectBox">
                <Bot />
                <select
                  id="player"
                  value={selectedId}
                  onChange={(e) => {
                    pick(e.target.value);
                    authorize(false);
                  }}
                >
                  <Options s={s} />
                </select>
                <ChevronDown />
              </div>
              {!profile ? (
                <small>宿主未提供独立会话，请先选择模拟或已配置的选手。</small>
              ) : profile.kind === "http" ? (
                <label className="check remote">
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(e) => authorize(e.target.checked)}
                  />
                  本局将题面与本人指导发送至 {new URL(profile.endpoint).host}
                  ，允许调用 {profile.model}，可能收费。
                </label>
              ) : (
                <small>离线脚本模拟 · 不调用外部模型</small>
              )}
            </div>
            <div className="field">
              <div className="heading">
                <label htmlFor="note">
                  本局指导 <span>可选</span>
                </label>
                <button
                  className="textButton"
                  onClick={() => expand(!advanced)}
                >
                  <SlidersHorizontal /> {advanced ? "收起" : "高级设置"}
                </button>
              </div>
              <textarea
                id="note"
                value={note.text}
                maxLength={400}
                onChange={(e) => change({ ...note, text: e.target.value })}
                placeholder={
                  "沿用策略 · " +
                  (s.strategy[role].text || "为选手补充一句指导")
                }
              />
              <div className="chips">
                {(author
                  ? ["让最近的路线看似可走", "设计紧凑迷宫"]
                  : ["先向下探索", "先向右探索"]
                ).map((t) => (
                  <button key={t} onClick={() => change({ ...note, text: t })}>
                    <Sparkles />
                    {t}
                  </button>
                ))}
              </div>
            </div>
            {advanced && (
              <div className="stack advanced">
                <Constraints role={role} value={note} change={change} />
                <small>
                  强制条件违规会拒绝结果，解题时不交卷。模拟支持“紧凑”“先向下”“先向右”，其他偏好仅传达。
                </small>
                {!author && (
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={manual}
                      onChange={(e) => wait(e.target.checked)}
                    />
                    领题后先补充指导（计入 45 秒）
                  </label>
                )}
              </div>
            )}
            <button
              className="primary launchBtn"
              disabled={
                !!(
                  s.busy ||
                  (s.room && (!s.room.online || s.room.queued > 0)) ||
                  sending ||
                  !profile ||
                  (profile.kind === "http" && !consent)
                )
              }
              onClick={start}
            >
              {author ? <Lightbulb /> : <Compass />}
              {s.busy
                ? "本机任务进行中"
                : author
                  ? "生成并发布"
                  : practice
                    ? "开始练习"
                    : mode === "quick"
                      ? "快速挑战"
                      : "领取并解题"}
              <ArrowRight />
            </button>
            {!author && !practice && (
              <small className="center">
                随机领取你尚未挑战的他人题目，首次挑战计成绩
              </small>
            )}
          </>
        )}
      </section>
    </div>
  );
}
function App() {
  const { state: s, error } = useArena();
  const [page, set] = useState<Page>("arena"),
    [detail, show] = useState<Entry>(),
    [retry, again] = useState<Retry>();
  const [message, notify] = useState("");
  const timer = useRef(0);
  const act: Act = (action, success) => {
    void action()
      .then(() => {
        if (success) toast(success);
      })
      .catch((e) => toast(e.message));
  };
  function toast(t: string) {
    notify(t);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => notify(""), 5200);
  }
  function go(p: Page) {
    set(p);
    show(undefined);
    window.scrollTo(0, 0);
  }
  function open(r: Entry) {
    show(r);
    if (!r.read) act(() => request("read", { seq: r.seq }));
  }
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") show(undefined);
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);
  if (!s)
    return (
      <main className="gate">
        <Logo />
        <h1>OpenArena</h1>
        <p>{error || "连接本机服务…"}</p>
      </main>
    );
  const unread = s.reports.filter((r) => !r.read).length;
  return (
    <>
      <header>
        <div className="frame bar">
          <button className="brand" onClick={() => go("arena")}>
            <Logo />
            OpenArena
          </button>
          <nav>
            {tabs.map(([p, name, Icon]) => (
              <button
                className={page === p ? "active" : ""}
                key={p}
                onClick={() => go(p)}
              >
                <Icon />
                {name}
                {p === "history" && unread > 0 && <em>{unread}</em>}
              </button>
            ))}
          </nav>
          <div className="identity">
            <span className="status">
              <i />
              {error ? "重新连接" : s.room ? "本机服务在线" : "本机在线"}
            </span>
            <b>{s.identity}</b>
            <span>身份 {s.identity}</span>
          </div>
        </div>
      </header>
      <main className="frame">
        {s.room && (
          <section
            className={"roomBar panel " + (s.room.online ? "" : "disconnected")}
          >
            <div>
              <b>邀请房间 · {s.room.name}</b>{" "}
              <small>
                #{s.room.id.slice(0, 8)}　身份 {s.identity}　·　战报游标{" "}
                {s.room.cursor}
              </small>
            </div>
            <span>
              {s.room.online ? "裁判已连接" : "裁判离线，自动重连中"}
              {s.room.queued > 0
                ? " · 交卷待确认 " + s.room.queued + " 份"
                : ""}
              {!s.room.online && (
                <small>{s.room.issue}。可查看已同步的战报。</small>
              )}
            </span>
            <button
              className="secondary"
              disabled={s.busy}
              onClick={() => act(() => request("sync"))}
            >
              立即同步
            </button>
          </section>
        )}
        {page === "arena" && (
          <Launch
            key={retry?.r.seq ?? 0}
            s={s}
            act={act}
            settings={() => go("settings")}
            history={() => go("history")}
            retry={retry}
            clear={() => again(undefined)}
            open={open}
          />
        )}
        {page === "settings" ? (
          <Settings s={s} act={act} back={() => go("arena")} />
        ) : (
          <List
            s={s}
            open={open}
            all={page === "history"}
            more={() => go("history")}
          />
        )}
      </main>
      {detail && (
        <Detail
          s={s}
          r={detail}
          close={() => show(undefined)}
          retry={(job, r, change) => {
            again({ job, r, change });
            go("arena");
          }}
        />
      )}
      {(message || error) && (
        <div className="toast" role="status">
          <Check />
          {message || error}
          <button className="quiet" onClick={() => notify("")}>
            <X />
          </button>
        </div>
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
