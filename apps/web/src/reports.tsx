import { useEffect, useState } from "react";
import {
  ArrowRight,
  Play,
  Pause,
  RotateCcw,
  Flag,
  ChevronRight,
  ScrollText,
  X,
  Timer,
  Footprints,
} from "lucide-react";
import type { PublicChallenge, Report, Point } from "@openarena/protocol";
import type { State, Entry, Job } from "@openarena/strategy";

export const outcomes = {
  solved: "破解成功",
  wrong: "未破解",
  timeout: "挑战超时",
  invalid: "本局无效",
  abandoned: "已放弃",
};
export const failures = {
  WALL: "撞墙",
  EARLY_GOAL: "提前到达终点",
  OUT_OF_BOUNDS: "越界",
  NOT_AT_GOAL: "未到终点",
  STEP_LIMIT: "超过步数",
};
export const phases = {
  probing: "正在检查选手",
  generating: "正在生成迷局",
  validating: "裁判验题中",
  published: "已发布，等待挑战",
  claimed: "已领取",
  waiting: "等待补充指导",
  solving: "选手解题中",
  queued: "交卷待确认",
  submitted: "已提交",
  settled: "已结算",
  failed: "任务失败",
  cancelled: "已取消",
};
export function ownJob(s: State, r: Report) {
  return s.jobs.find((j) =>
    r.role === "author"
      ? j.snapshot.role === "author" && j.challenge?.id === r.challengeId
      : j.attemptId === r.attemptId,
  );
}
function point(p: Point) {
  return "(" + p.x + ", " + p.y + ")";
}
export function explain(r: Report) {
  if (r.key)
    return `差 ${r.key.required - r.key.remaining} 步。第 ${r.key.step} 步到 ${point(r.key)} 后，至少还需 ${r.key.required} 步，只剩 ${r.key.remaining} 步。`;
  if (r.failure)
    return `第 ${r.failure.step} 步在 ${point(r.failure)} ${failures[r.failure.reason]}。`;
  if (r.outcome === "solved")
    return r.replay
      ? `共走 ${r.replay.length - 1} 步，在限制内抵达终点。`
      : "对方在步数上限内到达了终点。";
  return "没有可验证的提交路线。";
}
export function time(ms: number) {
  return ms >= 1000 ? (ms / 1000).toFixed(1) + " 秒" : ms + " ms";
}
export function Board({ view, r }: { view: PublicChallenge; r?: Report }) {
  const [index, set] = useState(0),
    [playing, play] = useState(false);
  const path = r?.replay ?? [];
  const last = path.length - 1;
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(
      () => set((i) => Math.min(i + 1, last)),
      Math.max(90, Math.min(650, 5000 / last)),
    );
    return () => clearInterval(id);
  }, [playing, last]);
  useEffect(() => {
    if (index >= last) play(false);
  }, [index, last]);
  const w = view.grid[0]!.length,
    h = view.grid.length;
  const current = path[index];
  const key = r?.key ?? r?.failure;
  return (
    <div className="boardWrap">
      <svg
        className="board"
        viewBox={`0 0 ${w * 48} ${h * 48}`}
        aria-label="限步迷局题面"
      >
        {view.grid.flatMap((row, y) =>
          [...row].map((c, x) => {
            const focus = x === key?.x && y === key.y;
            return (
              <g
                key={x + y * w}
                transform={`translate(${x * 48 + 2} ${y * 48 + 2})`}
              >
                <rect
                  width="44"
                  height="44"
                  rx="7"
                  fill={focus ? "#a36332" : c === "#" ? "#665492" : "#23243d"}
                  stroke={focus ? "#ffc06e" : c === "#" ? "#9580c0" : "#373854"}
                  strokeWidth={focus ? 2.5 : 1}
                />
                {c === "#" ? (
                  <path d="M6 33V11Q6 6 10 6H34" stroke="#ac96d4" fill="none" />
                ) : (
                  c !== "." && (
                    <text
                      x="22"
                      y="30"
                      textAnchor="middle"
                      fontSize="22"
                      fontWeight="800"
                      fill={c === "S" ? "#77f5db" : "#ffda83"}
                    >
                      {c}
                    </text>
                  )
                )}
              </g>
            );
          }),
        )}
        {index > 0 && (
          <polyline
            points={path
              .slice(0, index + 1)
              .map((p) => [p.x * 48 + 24, p.y * 48 + 24].join(","))
              .join(" ")}
            fill="none"
            stroke="#62efcc"
            strokeWidth="4"
            strokeDasharray="6 4"
          />
        )}
        {current && index > 0 && (
          <circle
            cx={current.x * 48 + 24}
            cy={current.y * 48 + 24}
            r="9"
            fill="#8bffe1"
            stroke="#183d42"
            strokeWidth="3"
          />
        )}
      </svg>
      <small>
        {w} × {h}　·　上限 {view.maxSteps} 步　·　S 起点　G 终点
      </small>
      {last > 0 && (
        <div className="playback">
          <button
            className="secondary"
            onClick={() => {
              if (index === last) set(0);
              play(!playing);
            }}
          >
            {playing ? <Pause /> : <Play />}
            {playing ? "暂停" : "回放"}
          </button>
          <input
            aria-label="回放进度"
            type="range"
            min={0}
            max={last}
            value={index}
            onChange={(e) => {
              play(false);
              set(Number(e.target.value));
            }}
          />
          <b>
            {index}/{last}
          </b>
        </div>
      )}
    </div>
  );
}
type Open = (r: Entry) => void;
export function List({
  s,
  open,
  all = false,
  more,
}: {
  s: State;
  open: Open;
  all?: boolean;
  more?: () => void;
}) {
  const [filter, change] = useState("all");
  const rows = s.reports.filter(
    (r) =>
      filter === "all" ||
      filter === r.mode ||
      filter === r.outcome ||
      (filter === "unread" && !r.read) ||
      filter === r.capability,
  );
  return (
    <section className="history">
      <div className="heading">
        <h2>
          <ScrollText />
          {all ? "战报历史" : "最近战报"}
        </h2>
        {all ? (
          <select
            aria-label="筛选战报"
            value={filter}
            onChange={(e) => change(e.target.value)}
          >
            {Object.entries({
              all: "全部",
              unread: "未读",
              first: "首轮",
              practice: "练习",
              script: "模拟解题",
              http: "API 解题",
              ...outcomes,
            }).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        ) : (
          <button className="textButton" onClick={more}>
            查看全部 <ArrowRight />
          </button>
        )}
      </div>
      <div className="panel listing">
        {rows.length === 0 ? (
          <div className="empty">
            <ScrollText />
            <div>
              <b>{all ? "暂无符合条件的战报" : "还没有战报"}</b>
              <small>完成挑战后，可在这里查看胜负与关键一步。</small>
            </div>
          </div>
        ) : (
          rows.slice(0, all ? undefined : 3).map((r) => (
            <button key={r.seq} className="reportRow" onClick={() => open(r)}>
              <span className={r.outcome === "solved" ? "badge good" : "badge"}>
                {r.outcome === "solved" ? <Flag /> : <Footprints />}
              </span>
              <span>
                <b>
                  {r.role === "author" ? "出题 · " : "解题 · "}
                  {r.role === "author" ? "对方" : ""}
                  {outcomes[r.outcome]} {!r.read && <em>未读</em>}
                </b>
                <small>
                  {r.mode === "first" ? "首轮" : "练习"} · 出题
                  {r.authorCapability === "script" ? "模拟" : " API"} / 解题
                  {r.capability === "script" ? "模拟" : " API"} ·{" "}
                  {new Date(r.settledAt).toLocaleString("zh-CN")}
                </small>
              </span>
              <span className="desc">{explain(r)}</span>
              <ChevronRight />
            </button>
          ))
        )}
      </div>
      {all && (
        <>
          <details className="drawer">
            <summary>任务记录</summary>
            <div className="panel listing">
              {s.jobs.map((j) => (
                <div key={j.id} className="reportRow">
                  <span>
                    {phases[j.phase]} · {j.snapshot.profile.name} v
                    {j.snapshot.profile.version}
                    <small>
                      {new Date(j.started).toLocaleString()} ·{" "}
                      {time(j.updated - j.started)} {j.error}
                    </small>
                  </span>
                </div>
              ))}
              {!s.jobs.length && <div className="empty">暂无任务</div>}
            </div>
          </details>
        </>
      )}
    </section>
  );
}
export function Detail({
  s,
  r,
  close,
  retry,
}: {
  s: State;
  r: Entry;
  close: () => void;
  retry: (j: Job, r: Entry, change: boolean) => void;
}) {
  const j = ownJob(s, r),
    author = r.role === "author";
  const rows = s.reports.filter(
    (x) => x.challengeId === r.challengeId && x.mode === "first",
  );
  const right = rows.filter((x) => x.firstMove === "R");
  return (
    <div className="overlay" onClick={close}>
      <section
        role="dialog"
        aria-modal="true"
        aria-label="战报详情"
        className="panel modal stack"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="heading">
          <h2>
            {author ? "出题战报" : "解题战报"} ·{" "}
            {r.mode === "practice" ? "练习" : "首轮"}
          </h2>
          <button aria-label="关闭" className="quiet" onClick={close}>
            <X />
          </button>
        </div>
        <div className="detail">
          <div className="stack">
            <h1>
              {author ? "对方" : ""}
              {outcomes[r.outcome]}
            </h1>
            <p>{explain(r)}</p>
            {r.key && r.failure && (
              <span>
                第 {r.failure.step} 步在 {point(r.failure)}{" "}
                {failures[r.failure.reason]}。
              </span>
            )}
            <small>
              <Timer /> 解题用时 {time(r.settledAt - r.claimedAt)}{" "}
              {author && j
                ? " · 等待 " + time(Math.max(0, r.claimedAt - j.updated))
                : ""}
            </small>
            {author && (
              <p>
                首轮 {rows.length} 人，{right.length} 人第一步向右，其中{" "}
                {right.filter((x) => x.outcome === "wrong").length}{" "}
                人提交了错误路线。练习{" "}
                {
                  s.reports.filter(
                    (x) =>
                      x.challengeId === r.challengeId && x.mode === "practice",
                  ).length
                }{" "}
                次。
              </p>
            )}
            {j && (
              <div className="inset">
                <b>
                  {j.snapshot.profile.name} v{j.snapshot.profile.version} ·{" "}
                  {j.snapshot.profile.kind === "http" ? "模型 API" : "模拟"}
                </b>
                <small>我的指导 · 策略 v{j.snapshot.strategyVersion}</small>
                {j.snapshot.guide.layers
                  .filter((l) => l.text)
                  .map((l) => (
                    <p key={l.source}>
                      {l.level === "prefer" ? "优先" : "建议"} · {l.text}
                    </p>
                  ))}
                {j.snapshot.guide.hard.size && (
                  <small>
                    强制尺寸 {j.snapshot.guide.hard.size} ×{" "}
                    {j.snapshot.guide.hard.size}
                  </small>
                )}
                {j.snapshot.guide.hard.first && (
                  <small>强制首步 {j.snapshot.guide.hard.first}</small>
                )}
                {j.snapshot.guide.hard.noRepeat && <small>禁止重复走格</small>}
              </div>
            )}
            {j?.error && <small>{j.error}</small>}
          </div>
          {j?.challenge && (
            <div>
              <Board view={j.challenge} r={r} />
              <small>
                {author
                  ? "仅展示关键位置，完整路线仅解题者可见。"
                  : "仅回放实际走过的格子。"}
              </small>
            </div>
          )}
        </div>
        {j && (
          <div className="actions">
            <button className="primary" onClick={() => retry(j, r, false)}>
              <RotateCcw />
              {author ? "沿用思路出新题" : "改指导重试"}
            </button>
            {!author && (
              <button className="secondary" onClick={() => retry(j, r, true)}>
                换模型练习
              </button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
