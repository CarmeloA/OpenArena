import { useState, useEffect } from "react";
import {
  Trophy,
  Send,
  Hourglass,
  Flag,
  ArrowRight,
  Compass,
} from "lucide-react";
import type { Job, Entry, State } from "@openarena/strategy";
import { request } from "./api.js";
import type { Act } from "./settings.js";
import { Board, explain, phases } from "./reports.js";
import { headline, resultFor } from "./flow.js";
function Countdown({ deadline }: { deadline: number }) {
  const [now, set] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => set(Date.now()), 250);
    return () => clearInterval(id);
  }, []);
  return <b>{Math.max(0, Math.ceil((deadline - now) / 1000))} 秒</b>;
}

export function Round({
  job,
  s,
  act,
  work,
  again,
  open,
  author,
  history,
}: {
  job: Job;
  s: State;
  act: Act;
  work: () => void;
  again: () => void;
  open: (r: Entry) => void;
  author: () => void;
  history: () => void;
}) {
  const [extra, set] = useState("");
  const r = resultFor(job, s.reports);
  const { phase, challenge, snapshot } = job;
  const waiting = phase === "waiting",
    published = phase === "published",
    empty = job.code === "EMPTY_POOL";
  const final =
    !!r || ["published", "settled", "failed", "cancelled"].includes(phase);
  const won =
    r && (r.role === "author" ? r.outcome === "wrong" : r.outcome === "solved");
  const Icon = won
    ? Trophy
    : r
      ? Flag
      : published
        ? Send
        : final
          ? Compass
          : Hourglass;
  return (
    <section className="round stack center">
      {waiting && challenge ? (
        <Board view={challenge} />
      ) : (
        <div className="medal">
          <Icon />
        </div>
      )}
      <div aria-live="polite">
        <small>
          {snapshot.profile.name} ·{" "}
          {snapshot.profile.kind === "script" ? "模拟" : "模型 API"}
          {snapshot.practiceOf ? " · 练习" : ""}
        </small>
        <h1>{r ? headline(r) : empty ? "暂时没有新题" : phases[phase]}</h1>
        {!final && phase !== "queued" && job.deadline && (
          <Countdown deadline={job.deadline} />
        )}
      </div>
      {r ? (
        <>
          <p>{explain(r)}</p>
          {job.error && <small>{job.error}</small>}
          <button className="textButton" onClick={() => open(r)}>
            {r.role === "solver" && r.replay ? "查看回放" : "查看战报"}
            <ArrowRight />
          </button>
        </>
      ) : waiting ? (
        <>
          <textarea
            aria-label="补充指导"
            placeholder="再补充一句指导…"
            maxLength={400}
            value={extra}
            onChange={(e) => set(e.target.value)}
          />
          <button
            className="primary"
            onClick={() =>
              act(() => request("control", { id: job.id, text: extra }))
            }
          >
            立即解题
          </button>
        </>
      ) : (
        <p>
          {job.error ??
            (published
              ? "对手完成挑战后，结果会保存在战报中。"
              : phase === "queued"
                ? "已保存答案，截止前自动重传。"
                : final
                  ? "可在战报中查看任务记录。"
                  : "可以切回工作，后台会继续运行。")}
        </p>
      )}
      {empty && (
        <button className="textButton" onClick={history}>
          从战报练习
        </button>
      )}
      {final ? (
        <button className="primary big" onClick={empty ? author : again}>
          {empty ? "转为出题" : "再来一局"}
        </button>
      ) : (
        !["submitted", "queued"].includes(phase) && (
          <button
            className="quiet"
            onClick={() => act(() => request("control", { id: job.id }))}
          >
            {job.attemptId ? "放弃本次挑战" : "取消任务"}
          </button>
        )
      )}
      {!waiting && (
        <button className={final ? "quiet" : "primary big"} onClick={work}>
          继续工作
        </button>
      )}
    </section>
  );
}
