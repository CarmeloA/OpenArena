import { it, expect, afterEach, beforeEach, vi } from "vitest";
import { createServer, type Server } from "node:http";
import { ChatAdapter, validateEndpoint } from "@openarena/adapters";
import { mazeV1 } from "@openarena/challenges";
import { once } from "node:events";

let server: Server, endpoint: string;
let messages: string[],
  content: unknown,
  refuse: boolean,
  status: number,
  delay: boolean;
const view = mazeV1.project("m", mazeV1.examples.alternate);
const config = () => ({
  model: "unit",
  keyRef: "OPENARENA_A_TEST_KEY",
  endpoint,
  instructions: "只属于本人",
});
const budget = () => ({
  signal: new AbortController().signal,
  deadline: Date.now() + 2500,
});
beforeEach(async () => {
  vi.stubEnv("OPENARENA_A_TEST_KEY", "unit-secret");
  messages = [];
  content = { moves: "RRRDDD" };
  refuse = false;
  status = 200;
  delay = false;
  server = createServer(async (req, res) => {
    if (delay) return;
    if (req.headers.authorization !== "Bearer unit-secret") {
      res.writeHead(401);
      res.end();
      return;
    }
    if (req.url === "/v1/models" && req.method === "GET") {
      res.end(JSON.stringify({ data: [{ id: "unit" }] }));
      return;
    }
    if (req.url !== "/v1/chat/completions" || req.method !== "POST") {
      res.writeHead(404);
      res.end();
      return;
    }
    let text = "";
    for await (const c of req) text += c;
    messages.push(text);
    res.writeHead(status);
    res.end(
      JSON.stringify({
        choices: [
          {
            message: {
              refusal: refuse ? "private refusal" : null,
              content: JSON.stringify(content),
            },
          },
        ],
      }),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  if (!addr || typeof addr === "string") throw Error();
  endpoint = "http://127.0.0.1:" + addr.port + "/v1";
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  vi.unstubAllEnvs();
});
it("真实回环 HTTP 传输，按模型清单探测，解题只发送公开题面与本人指导", async () => {
  const model = new ChatAdapter(config());
  await model.probe(budget());
  expect(messages).toHaveLength(0);
  expect(await model.solve(view, budget())).toEqual(content);
  expect(messages[0]).not.toMatch(
    /witness|unit-secret|process.env|tools|strategy_versions/,
  );
  expect(messages[0]).toContain("只属于本人");
  expect(JSON.parse(messages[0]!)).toMatchObject({
    model: "unit",
    response_format: { type: "json_object" },
    stream: false,
  });
  content = mazeV1.examples.positive;
  expect(await model.generateChallenge(budget(), "请修复")).toEqual(content);
  expect(messages[1]).toContain("请修复");
});
it("未知模型和缺少密钥在生成前失败", async () => {
  await expect(
    new ChatAdapter({ ...config(), model: "missing" }).probe(budget()),
  ).rejects.toMatchObject({ code: "MODEL" });
  vi.stubEnv("OPENARENA_A_TEST_KEY", "");
  await expect(new ChatAdapter(config()).probe(budget())).rejects.toMatchObject(
    { code: "KEY" },
  );
  expect(messages).toHaveLength(0);
});
it("拒绝调用、响应格式和供应商失败均不暴露原文或自动重试", async () => {
  const model = new ChatAdapter(config());
  refuse = true;
  await expect(model.solve(view, budget())).rejects.toMatchObject({
    code: "REFUSED",
  });
  refuse = false;
  content = { moves: "L", secret: true };
  await expect(model.solve(view, budget())).rejects.toMatchObject({
    code: "FORMAT",
  });
  status = 429;
  await expect(model.solve(view, budget())).rejects.toMatchObject({
    code: "PROVIDER",
  });
  expect(messages).toHaveLength(3);
});
it("挂起的 HTTP 调用可取消并受截止时间限制", async () => {
  delay = true;
  const adapter = new ChatAdapter(config());
  await expect(
    adapter.probe({ ...budget(), deadline: Date.now() + 50 }),
  ).rejects.toMatchObject({ code: "TIMEOUT" });
  const c = new AbortController();
  const pending = adapter.solve(view, { ...budget(), signal: c.signal });
  c.abort();
  await expect(pending).rejects.toMatchObject({ code: "CANCELLED" });
});
it("只允许本机明文 HTTP 或 HTTPS，禁止在 URL 填密钥", () => {
  for (const url of [
    "http://example.org/v1",
    "https://u:key@example.org",
    "https://example.org?key=x",
    "file:///test",
  ]) {
    expect(() => validateEndpoint(url)).toThrow();
  }
});
