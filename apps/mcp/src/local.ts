import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import type { State, Start } from "@openarena/strategy";

export class ToolError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
export interface Local {
  state(): Promise<State>;
  start(data: Start): Promise<string>;
  cancel(jobId: string): Promise<void>;
}
// Never interpolate backend or model text in a tool response.
const reasons = new Map(
  Object.entries({
    BUSY: "本机已有任务，请稍后再试。",
    CONFLICT: "策略强制条件冲突，请调整后再试。",
    PENDING: "上一份交卷仍待确认。",
    PRACTICE: "请选择本人的首轮战报进行练习。",
    CONSENT: "请先确认本次模型调用。",
    STALE_PROFILE: "选手版本已变更，请重新确认。",
    NOT_ACTIVE: "任务不存在或已结束。",
    ENDED: "已提交，不能取消。",
    SESSION: "本机会话无效，请检查端口与身份。",
    EMPTY_POOL: "没有新题，可以出题或从战报练习。",
    OFFLINE: "裁判暂未连接。",
    TIMEOUT: "任务超时。",
    INTERRUPTED: "本机服务已重启，未重发推理。",
    CONSTRAINT: "未满足强制条件。",
    DUPLICATE: "题目重复。",
    INVALID: "请检查参数。",
    UNAVAILABLE: "选手不可用。",
    CANCELLED: "任务已取消。",
    MODEL: "供应商未提供所选模型。",
    KEY: "本机未配置模型密钥。",
    FORMAT: "选手响应格式错误。",
    REFUSED: "选手拒绝请求。",
    PROVIDER: "供应商未能完成请求。",
    NOT_FOUND: "记录不存在或已过期。",
    SYNC: "战报同步中，请稍后查询。",
  }),
);
export function publicFailure(code: string) {
  const known = reasons.get(code);
  return {
    code: known ? code : "SERVICE",
    message: known ?? "请在极简网页中查看失败详情。",
  };
}
const options = z.strictObject({
  room: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,32}$/)
    .optional(),
  seat: z.enum(["A", "B"]),
  port: z.coerce.number().int().min(1024).max(65535),
});
export function localClient(root: string, args: string[]): Local {
  const { values } = parseArgs({
    args,
    options: {
      seat: { type: "string" },
      port: { type: "string" },
      room: { type: "string" },
    },
  });
  const { room, seat, port } = options.parse(values);
  const origin = "http://127.0.0.1:" + port;
  function credential() {
    try {
      const key = room
        ? readFileSync(join(root, "clients", room, seat, "browser.txt"), "utf8")
        : JSON.parse(
            readFileSync(join(root, "local", "sessions.json"), "utf8"),
          )[seat];
      return z
        .string()
        .regex(/^[A-Za-z0-9_-]{43}$/)
        .parse(key);
    } catch {
      throw new ToolError(
        "NO_SESSION",
        "请先启动对应的 OpenArena 本机客户端。",
      );
    }
  }
  async function call(path: "state" | "jobs" | "control", data?: object) {
    const key = credential();
    let res: Response;
    try {
      res = await fetch(origin + "/local/" + path, {
        method: data ? "POST" : "GET",
        redirect: "error",
        signal: AbortSignal.timeout(4500),
        headers: {
          origin,
          authorization: "Bearer " + key,
          ...(data ? { "content-type": "application/json" } : {}),
        },
        ...(data ? { body: JSON.stringify(data) } : {}),
      });
      if (res.ok) return await res.json();
    } catch {
      throw new ToolError(
        "OFFLINE",
        "本机服务未响应。请确认客户端已启动，发起任务后若丢失响应请先查进度。",
      );
    }
    const error = await res.json();
    const safe = publicFailure(error.code);
    throw new ToolError(safe.code, safe.message);
  }
  return {
    async state() {
      const state: State = await call("state");
      if (state.identity !== seat || state.room?.name !== room)
        throw new ToolError("SCOPE", "客户端与绑定身份不匹配。");
      return state;
    },
    async start(data) {
      return z.uuid().parse((await call("jobs", data)).id);
    },
    async cancel(id) {
      await call("control", { id });
    },
  };
}
