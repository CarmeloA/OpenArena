import { useState } from "react";
import { ChevronDown, SlidersHorizontal, ArrowRight, Bot } from "lucide-react";
import type { State, Role } from "@openarena/strategy";
import { Options, Constraints, type Act } from "./settings.js";
import { plan, type Retry } from "./flow.js";
import { request } from "./api.js";

export function StrategyStep({
  s,
  role,
  retry,
  act,
  track,
  settings,
}: {
  s: State;
  role: Role;
  retry: Retry | undefined;
  act: Act;
  track: (id: string) => void;
  settings: () => void;
}) {
  const initial = plan(role, retry);
  const [note, set] = useState(initial.note),
    [manual, wait] = useState(false),
    [player, pick] = useState(initial.player),
    [approval, allow] = useState(""),
    [sending, send] = useState(false);
  const author = role === "author",
    selected = player ?? s.choices[role] ?? s.choices.default;
  const profile = s.profiles.find((p) => p.id === selected);
  const offer =
    selected === "follow" && !retry?.change
      ? s.profiles.find((p) => p.id === "down-first" && p.kind === "script")
      : undefined;
  const chosen = profile ?? offer;
  const revision = chosen?.id + "@" + chosen?.version;
  const consent = approval === revision && chosen?.kind === "http";
  const suggestions = author
    ? ["设计紧凑迷宫", "让最近的路线看似可走"]
    : ["先向下探索", "先向右探索"];
  function start() {
    if (!chosen || sending) return;
    send(true);
    act(async () => {
      let id: string;
      try {
        ({ id } = await request<{ id: string }>("jobs", {
          role,
          profileId: chosen.id,
          profileVersion: chosen.version,
          note,
          manual: !author && manual,
          practiceOf: initial.practice,
          consent,
        }));
      } finally {
        send(false);
      }
      track(id);
      if (s.choices[role] !== chosen.id)
        await request("choices", { ...s.choices, [role]: chosen.id });
    });
  }
  return (
    <section className="turn stack">
      <div className="center">
        <h1>
          {initial.practice ? "原题练习" : author ? "出题策略" : "解题策略"}
        </h1>
        <small>
          {initial.practice
            ? "保留首轮成绩"
            : author
              ? "设计一道能难住对手的迷局"
              : "领取后 45 秒内到达终点"}
        </small>
      </div>
      <div className="field">
        <textarea
          aria-label="本局策略"
          value={note.text}
          maxLength={400}
          onChange={(e) => set({ ...note, text: e.target.value })}
          placeholder={
            "沿用策略 · " + (s.strategy[role].text || "也可以写一句指导")
          }
        />
        <div className="chips">
          {suggestions.map((t) => (
            <button
              key={t}
              aria-pressed={note.text === t}
              onClick={() => set({ ...note, text: note.text === t ? "" : t })}
            >
              {t}
            </button>
          ))}
        </div>
      </div>
      <details open={!!retry?.change} className="drawer">
        <summary>
          <Bot />
          {profile
            ? profile.name + (profile.kind === "http" ? " · API" : " · 模拟")
            : offer
              ? "当前 Agent 不可用"
              : "请选择选手"}
          <ChevronDown />
        </summary>
        <div className="stack">
          <select
            aria-label="本局选手"
            value={selected}
            onChange={(e) => {
              pick(e.target.value);
              allow("");
            }}
          >
            <Options s={s} />
          </select>
          <button className="textButton" onClick={settings}>
            管理选手与默认策略
          </button>
        </div>
      </details>
      {chosen?.kind === "http" && (
        <label className="check remote">
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => allow(e.target.checked ? revision : "")}
          />
          本局将题面与本人指导发送至 {new URL(chosen.endpoint).host}，允许调用{" "}
          {chosen.model}，可能收费。
        </label>
      )}
      <details className="drawer">
        <summary>
          <SlidersHorizontal />
          本局设置 {manual ? "· 先看题" : ""}
          {Object.values(note.hard).some(Boolean) ? " · 有强制条件" : ""}
          <ChevronDown />
        </summary>
        <div className="stack">
          <Constraints role={role} value={note} change={set} />
          <small>
            强制条件违规会拒绝结果。模拟仅识别紧凑、先向下、先向右等有限指令。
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
      </details>
      <button
        className="primary big"
        disabled={
          !!(
            sending ||
            s.busy ||
            !chosen ||
            (s.room && (!s.room.online || s.room.queued)) ||
            (chosen?.kind === "http" && !consent)
          )
        }
        onClick={start}
      >
        {sending
          ? "正在发起…"
          : s.busy
            ? "本机任务进行中"
            : !chosen
              ? "请先选择选手"
              : (offer ? "用探路者（模拟）" : "") +
                (initial.practice
                  ? "开始练习"
                  : author
                    ? "生成并发布"
                    : "领取并解题")}
        <ArrowRight />
      </button>
    </section>
  );
}
