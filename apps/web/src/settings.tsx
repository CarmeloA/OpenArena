import { useState } from "react";
import {
  Check,
  Plus,
  SlidersHorizontal,
  Bot,
  Cloud,
  ChevronRight,
} from "lucide-react";
import {
  type Instruction,
  type ProfileInput,
  type Role,
  type State,
  type Choices,
} from "@openarena/strategy";
import { request } from "./api.js";

export type Act = (action: () => Promise<unknown>, success?: string) => void;
export function Options({
  s,
  inherit = false,
}: {
  s: State;
  inherit?: boolean;
}) {
  return (
    <>
      {inherit && <option value="">沿用默认选手</option>}
      <option value="follow" disabled>
        跟随当前 · 不可用
      </option>
      {s.profiles.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name} · {p.kind === "http" ? "模型 API" : "模拟"} v{p.version}
        </option>
      ))}
    </>
  );
}
export function Constraints({
  value,
  change,
  role,
}: {
  value: Instruction;
  change: (v: Instruction) => void;
  role?: Role;
}) {
  const patch = (p: Instruction["hard"]) =>
    change({ ...value, hard: { ...value.hard, ...p } });
  return (
    <div className="constraints">
      <label>
        指导等级
        <select
          value={value.level}
          onChange={(e) =>
            change({ ...value, level: e.target.value as Instruction["level"] })
          }
        >
          <option value="prefer">优先</option>
          <option value="suggest">建议</option>
        </select>
      </label>
      {role !== "solver" && (
        <label>
          强制尺寸
          <select
            value={value.hard.size ?? ""}
            onChange={(e) =>
              patch({ size: Number(e.target.value) || undefined })
            }
          >
            <option value="">不限</option>
            {[4, 5, 6, 7, 8].map((n) => (
              <option key={n} value={n}>
                {n} × {n}
              </option>
            ))}
          </select>
        </label>
      )}
      {role !== "author" && (
        <>
          <label>
            强制首步
            <select
              value={value.hard.first ?? ""}
              onChange={(e) =>
                patch({
                  first: (e.target.value ||
                    undefined) as Instruction["hard"]["first"],
                })
              }
            >
              <option value="">不限</option>
              {["U 上", "D 下", "L 左", "R 右"].map((m) => (
                <option key={m} value={m[0]}>
                  {m}
                </option>
              ))}
            </select>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={!!value.hard.noRepeat}
              onChange={(e) => patch({ noRepeat: e.target.checked })}
            />
            禁止重复走格
          </label>
        </>
      )}
    </div>
  );
}
const initial: ProfileInput = {
  name: "",
  model: "",
  keyRef: "",
  endpoint: "",
  timeout: 45,
  calls: 2,
};
export function Settings({ s, act }: { s: State; act: Act }) {
  const [edit, setEdit] = useState<string>();
  const [p, setP] = useState(initial);
  const [choices, select] = useState<Choices>(s.choices);
  const [draft, update] = useState(s.strategy);
  function field(
    k: "name" | "model" | "endpoint" | "keyRef",
    title: string,
    hint: string,
  ) {
    return (
      <label>
        {title}
        <input
          type="text"
          required={k !== "keyRef"}
          placeholder={hint}
          value={p[k]}
          onChange={(e) => setP({ ...p, [k]: e.target.value })}
        />
      </label>
    );
  }
  return (
    <>
      <h1>设置</h1>
      <div className="preferences stack">
        {s.room && (
          <details className="drawer">
            <summary>
              邀请房间 · {s.room.name}
              <ChevronRight />
            </summary>
            <div className="stack">
              <small>
                #{s.room.id.slice(0, 8)} · 身份 {s.identity} · 战报游标{" "}
                {s.room.cursor} · 待交卷 {s.room.queued}
              </small>
              <p>{s.room.online ? "裁判已连接" : s.room.issue}</p>
              <small>
                邀请好友时，请让裁判管理员私下传递对方席位的一次性邀请文件。请勿分享本机登录入口。
              </small>
              <button
                className="secondary"
                disabled={s.busy}
                onClick={() => act(() => request("sync", {}))}
              >
                立即同步
              </button>
            </div>
          </details>
        )}
        <details className="drawer">
          <summary>
            本机选手与模型
            <ChevronRight />
          </summary>
          <div className="stack">
            {s.profiles.map(({ id, version, kind, ...profile }) => (
              <button
                key={id}
                className="row"
                disabled={kind === "script"}
                onClick={() => {
                  setEdit(id);
                  setP(profile);
                }}
              >
                {kind === "script" ? <Bot /> : <Cloud />}
                <span>
                  {profile.name} · v{version}
                  <small>
                    {kind === "script" ? "离线模拟" : "模型 API"} ·{" "}
                    {profile.model}
                  </small>
                </span>
                {kind === "http" && <ChevronRight />}
              </button>
            ))}
            <small>
              宿主未提供独立 Agent 会话，无法跟随当前。模拟选手不调用外部服务。
            </small>
            {edit === undefined ? (
              <button
                className="secondary"
                onClick={() => {
                  setP(initial);
                  setEdit("");
                }}
              >
                <Plus />
                添加兼容模型
              </button>
            ) : (
              <form
                className="stack"
                onSubmit={(e) => {
                  e.preventDefault();
                  act(async () => {
                    await request("profiles", {
                      profile: p,
                      ...(edit ? { id: edit } : {}),
                    });
                    setEdit(undefined);
                  }, "选手已保存");
                }}
              >
                <h3>Chat Completions · {edit ? "创建新版本" : "新选手"}</h3>
                {field("name", "选手名称", "自定义名称")}
                {field("endpoint", "API 基址", "http://127.0.0.1:1234/v1")}
                {field("model", "模型 ID", "服务商提供的模型名称")}
                {field(
                  "keyRef",
                  "密钥环境变量名（可留空）",
                  "OPENARENA_" + s.identity + "_MODEL_KEY",
                )}
                <small>
                  仅填写 OPENARENA_{s.identity}_…_KEY
                  变量名，切勿填写密钥。请核实地址，调用时会将凭据发送给该服务。需支持
                  GET /models 和 JSON 输出。
                </small>
                <label>
                  单次超时（秒）
                  <input
                    type="number"
                    min="1"
                    max="45"
                    value={p.timeout}
                    onChange={(e) =>
                      setP({ ...p, timeout: Number(e.target.value) })
                    }
                  />
                </label>
                <label>
                  出题调用上限
                  <select
                    value={p.calls}
                    onChange={(e) =>
                      setP({ ...p, calls: Number(e.target.value) })
                    }
                  >
                    <option value={2}>2 次，含一次修复</option>
                    <option value={1}>1 次</option>
                  </select>
                </label>
                <div className="actions">
                  <button
                    type="button"
                    className="quiet"
                    onClick={() => setEdit(undefined)}
                  >
                    取消
                  </button>
                  <button className="primary">
                    <Check />
                    保存选手
                  </button>
                </div>
              </form>
            )}
          </div>
        </details>
        <details className="drawer">
          <summary>
            选手偏好
            <ChevronRight />
          </summary>
          <div className="stack">
            {(["default", "author", "solver"] as const).map((k) => (
              <label key={k}>
                {
                  {
                    default: "默认选手",
                    author: "出题选手",
                    solver: "解题选手",
                  }[k]
                }
                <select
                  value={choices[k] ?? ""}
                  onChange={(e) =>
                    select({ ...choices, [k]: e.target.value || undefined })
                  }
                >
                  <Options s={s} inherit={k !== "default"} />
                </select>
              </label>
            ))}
            <button
              className="secondary"
              onClick={() =>
                act(() => request("choices", choices), "选手偏好已保存")
              }
            >
              保存选手偏好
            </button>
          </div>
        </details>
        <details className="drawer">
          <summary>
            <SlidersHorizontal />
            常用策略 · v{s.version}
            <ChevronRight />
          </summary>
          <div className="stack">
            <small>
              按通用、角色、本局的顺序传达。自然语言只作为偏好，强制条件取交集，违规会在本机拒绝。
            </small>
            {(["common", "author", "solver"] as const).map((k) => {
              const change = (v: Instruction) => update({ ...draft, [k]: v });
              return (
                <div key={k} className="stack strategy">
                  <label>
                    {
                      {
                        common: "通用策略",
                        author: "限步迷局 · 出题",
                        solver: "限步迷局 · 解题",
                      }[k]
                    }
                    <textarea
                      maxLength={400}
                      value={draft[k].text}
                      onChange={(e) =>
                        change({ ...draft[k], text: e.target.value })
                      }
                    />
                  </label>
                  <Constraints
                    value={draft[k]}
                    change={change}
                    {...(k === "common" ? {} : { role: k })}
                  />
                </div>
              );
            })}
            <button
              className="primary"
              onClick={() =>
                act(
                  () => request("strategy", draft),
                  "策略已保存，下次自动沿用",
                )
              }
            >
              <Check />
              保存策略
            </button>
          </div>
        </details>
      </div>
    </>
  );
}
