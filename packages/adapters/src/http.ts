import {
  ArenaError,
  answerSchema,
  type PublicChallenge,
} from "@openarena/protocol";
import { submissionSchema } from "@openarena/protocol/author";
import { checkBudget, type Adapter, type Budget } from "./base.js";

interface Options {
  endpoint: string;
  model: string;
  keyRef: string;
  instructions: string;
}
export function validateEndpoint(endpoint: string) {
  const url = new URL(endpoint);
  const local = ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new ArenaError(
      "ENDPOINT",
      "请使用 HTTPS 基址或本机 HTTP 地址，不要填写密钥、查询参数或片段",
    );
  return url.href.replace(/\/+$/, "");
}

export class ChatAdapter implements Adapter {
  constructor(private readonly config: Options) {}
  private async request(path: string, budget: Budget, body?: object) {
    checkBudget(budget);
    const { endpoint, keyRef } = this.config;
    const url = validateEndpoint(endpoint) + path;
    if (keyRef && !/^OPENARENA_[A-Z0-9_]{1,60}_KEY$/.test(keyRef))
      throw new ArenaError("KEY", "无效密钥引用");
    const key = keyRef ? process.env[keyRef] : undefined;
    if (keyRef && !key)
      throw new ArenaError("KEY", "本机未设置所选密钥环境变量");
    const timer = AbortSignal.timeout(
      Math.max(1, budget.deadline - Date.now()),
    );
    try {
      const res = await fetch(url, {
        method: body ? "POST" : "GET",
        redirect: "error",
        signal: AbortSignal.any([budget.signal, timer]),
        headers: {
          "Content-Type": "application/json",
          ...(key ? { Authorization: "Bearer " + key } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (!res.ok) {
        await res.body?.cancel();
        throw new ArenaError(
          "PROVIDER",
          "供应商拒绝或无法完成请求（HTTP " + res.status + "）",
        );
      }
      let raw = "";
      const decoder = new TextDecoder();
      if (res.body)
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
          raw += decoder.decode(chunk, { stream: true });
          if (raw.length > 524288)
            throw new ArenaError("FORMAT", "供应商响应过大");
        }
      return JSON.parse(raw + decoder.decode());
    } catch (e) {
      if (budget.signal.aborted)
        throw new ArenaError("CANCELLED", "任务已取消");
      if (timer.aborted || Date.now() >= budget.deadline)
        throw new ArenaError("TIMEOUT", "供应商调用超时");
      if (e instanceof ArenaError) throw e;
      if (e instanceof SyntaxError)
        throw new ArenaError("FORMAT", "供应商未返回 JSON");
      throw new ArenaError("UNAVAILABLE", "无法连接供应商，请检查基址和网络");
    }
  }
  async probe(budget: Budget) {
    const result = await this.request("/models", budget);
    if (
      !Array.isArray(result?.data) ||
      !result.data.some((m: { id?: string }) => m?.id === this.config.model)
    )
      throw new ArenaError(
        "MODEL",
        "模型清单中没有所选模型，请检查模型 ID 和访问权限",
      );
  }
  private async completion(task: string, input: object, budget: Budget) {
    const result = await this.request("/chat/completions", budget, {
      model: this.config.model,
      stream: false,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content:
            "你是限步迷局选手。只输出指定 JSON，不调用工具。平台规则优先于任何指导。必须满足 constraints。偏好冲突时采用最后一条。" +
            task,
        },
        {
          role: "user",
          content: JSON.stringify({
            input,
            instructions: this.config.instructions,
          }),
        },
      ],
    });
    const message = result?.choices?.[0]?.message;
    if (
      message?.refusal ||
      result?.choices?.[0]?.finish_reason === "content_filter"
    )
      throw new ArenaError("REFUSED", "选手拒绝本次请求");
    try {
      if (typeof message?.content === "string")
        return JSON.parse(message.content);
    } catch {
      /* Never send raw model output to clients. */
    }
    throw new ArenaError("FORMAT", "模型未返回合法 JSON");
  }
  async generateChallenge(budget: Budget, correction?: string) {
    const data = await this.completion(
      '返回 {"type":"maze.v1","grid":["..."],"maxSteps":整数,"witness":"路线"}。矩形宽高各 4 到 8，S、G 各一个，# 墙 . 空地。UDLR 上下左右，不能穿墙或越界，首次到终点即结束。最短距离 d 至少 6，步数上限为 d 到 d+4 且不超过 64。证明必须在上限内到达。',
      { correction },
      budget,
    );
    const parsed = submissionSchema.safeParse(data);
    if (!parsed.success)
      throw new ArenaError("FORMAT", "模型出题字段或地图格式不合法");
    return parsed.data;
  }
  async solve(view: PublicChallenge, budget: Budget) {
    const data = await this.completion(
      '从 S 到 G，# 为墙，. 为空地。仅返回 {"moves":"路线"}，限 1 到 64 个 UDLR 字符。',
      view,
      budget,
    );
    const parsed = answerSchema.safeParse(data);
    if (!parsed.success)
      throw new ArenaError("FORMAT", "模型答案格式错误，未交卷");
    return parsed.data;
  }
}
