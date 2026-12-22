import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { tmpdir } from "node:os";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createServer as socket } from "node:net";
import { randomBytes, randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createLocal } from "../apps/local/src/index.js";
import { makeAdapter } from "../apps/local/src/runner.js";
import { createServer } from "../apps/mcp/src/tools.js";
import { localClient } from "../apps/mcp/src/local.js";

const tokens = {
  A: randomBytes(32).toString("base64url"),
  B: randomBytes(32).toString("base64url"),
};
const factory = vi.fn(makeAdapter);
let dir: string, port: number, app: Awaited<ReturnType<typeof createLocal>>;
const connections: Client[] = [];
async function agent(seat: "A" | "B") {
  const client = new Client({ name: "test", version: "1" });
  const server = createServer(
    localClient(dir, ["--seat", seat, "--port", String(port)]),
  );
  const [left, right] = InMemoryTransport.createLinkedPair();
  await server.connect(left);
  await client.connect(right);
  connections.push(client);
  async function call(
    name: string,
    args: Record<string, unknown> = {},
    error?: string,
  ) {
    const result = await client.callTool({ name, arguments: args });
    expect(JSON.stringify(result)).not.toMatch(
      /witness|DDDDRRRR|private-note|PRIVATE_KEY|keyRef|replay|endpoint|snapshot|grid|sensitive-path/,
    );
    for (const secret of Object.values(tokens))
      expect(JSON.stringify(result)).not.toContain(secret);
    expect(result.isError).toBe(!!error);
    if (error) expect(result.structuredContent).toMatchObject({ code: error });
    return result.structuredContent as Record<string, unknown>;
  }
  return { client, call };
}
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "oa-mcp-"));
  const server = socket();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw Error();
  port = addr.port;
  await new Promise<void>((done) => server.close(() => done()));
  mkdirSync(join(dir, "local"));
  writeFileSync(join(dir, "local", "sessions.json"), JSON.stringify(tokens));
  factory.mockReset().mockImplementation(makeAdapter);
  app = await createLocal({
    dir,
    origin: "http://127.0.0.1:" + port,
    tokens,
    factory,
  });
  await app.listen({ port, host: "127.0.0.1" });
});
afterEach(async () => {
  for (const c of connections.splice(0)) await c.close();
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});
const publish = {
  role: "author",
  profileId: "down-first",
  note: { text: "private-note" },
};
it("仅显式注册四个工具，拒绝越权、原始题面和额外调用参数", async () => {
  const { call, client } = await agent("A");
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name).sort()).toEqual([
    "arena_cancel",
    "arena_report",
    "arena_start",
    "arena_status",
  ]);
  for (const t of tools) expect(t.inputSchema.additionalProperties).toBe(false);
  for (const arg of [
    { seat: "B" },
    { token: "x" },
    { endpoint: "https://example.com" },
    { witness: "x" },
    { note: { tool: "read" } },
    { manual: true },
    { note: { text: "x".repeat(401) } },
  ])
    await call("arena_start", { ...publish, ...arg }, "INVALID");
  await call("arena_status", { jobId: "bad" }, "INVALID");
  await call("arena_report", { limit: 21 }, "INVALID");
  await call("arena_cancel", {}, "INVALID");
  await call("unknown", {}, "UNKNOWN_TOOL");
  expect(factory).not.toHaveBeenCalled();
});
it("发起立即返回、查询运行中状态、跨身份不可取消，取消不创建挑战", async () => {
  const a = await agent("A"),
    b = await agent("B");
  factory.mockImplementation((...args) => {
    const adapter = makeAdapter(...args);
    adapter.probe = ({ signal }) =>
      new Promise<void>((done) =>
        signal.addEventListener("abort", () => done(), { once: true }),
      );
    return adapter;
  });
  const { jobId } = await a.call("arena_start", publish);
  expect(jobId).toBeTypeOf("string");
  expect(await a.call("arena_status", { jobId })).toMatchObject({
    job: { phase: "probing" },
  });
  for (const tool of ["arena_cancel", "arena_status", "arena_report"])
    await b.call(tool, { jobId }, "NOT_FOUND");
  await a.call("arena_start", publish, "BUSY");
  await a.call("arena_cancel", { jobId });
  await vi.waitFor(async () =>
    expect(await a.call("arena_status", { jobId })).toMatchObject({
      job: { phase: "cancelled" },
    }),
  );
  await a.call("arena_cancel", { jobId }, "NOT_ACTIVE");
  expect(await a.call("arena_report")).toMatchObject({ reports: [] });
});
it("任务跨 MCP 连接保留，战报分角色、区分练习、游标翻页且不标已读", async () => {
  const a = await agent("A"),
    b = await agent("B");
  const pub = await a.call("arena_start", publish);
  await a.client.close();
  const again = await agent("A");
  await vi.waitFor(async () =>
    expect(
      await again.call("arena_status", { jobId: pub.jobId }),
    ).toMatchObject({ job: { phase: "published" } }),
  );
  const { jobId } = await b.call("arena_start", {
    role: "solver",
    profileId: "right-first",
  });
  await vi.waitFor(async () =>
    expect(await b.call("arena_status", { jobId })).toMatchObject({
      job: { phase: "settled" },
    }),
  );
  const first = await b.call("arena_report", { jobId });
  expect(first).toMatchObject({
    reports: [
      {
        read: false,
        solverOutcome: "wrong",
        mode: "first",
        keyStep: { shortBy: 2 },
      },
    ],
  });
  const practiceOf = (first.reports as { attemptId: string }[])[0]!.attemptId;
  await again.call(
    "arena_start",
    { role: "solver", profileId: "down-first", practiceOf },
    "PRACTICE",
  );
  const retry = await b.call("arena_start", {
    role: "solver",
    profileId: "down-first",
    practiceOf,
  });
  await vi.waitFor(async () =>
    expect(await b.call("arena_report", { jobId: retry.jobId })).toMatchObject({
      reports: [{ mode: "practice", solverOutcome: "solved" }],
    }),
  );
  const page = await again.call("arena_report", {
    jobId: pub.jobId,
    limit: 1,
    unreadOnly: true,
  });
  expect(page).toMatchObject({
    reports: [{ role: "author", mode: "practice" }],
  });
  expect(
    await again.call("arena_report", { beforeSeq: page.nextBeforeSeq }),
  ).toMatchObject({
    reports: [{ role: "author", mode: "first" }],
    nextBeforeSeq: null,
  });
  expect(await again.call("arena_status")).toMatchObject({ unread: 2 });
});
it("禁止默认降级，HTTP 明确确认和版本校验在调用之前完成", async () => {
  const a = await agent("A");
  await a.call("arena_start", { role: "solver" }, "UNAVAILABLE");
  const origin = "http://127.0.0.1:" + port;
  const res = await app.inject({
    url: "/local/profiles",
    method: "POST",
    headers: {
      origin,
      host: new URL(origin).host,
      authorization: "Bearer " + tokens.A,
    },
    payload: {
      profile: {
        name: "local",
        endpoint: origin + "/sensitive-path",
        keyRef: "OPENARENA_A_PRIVATE_KEY",
        model: "unit",
        timeout: 5,
        calls: 1,
      },
    },
  });
  const profileId = res.json().id;
  expect(profileId).toBeTypeOf("string");
  const args = { role: "solver", profileId };
  expect(await a.call("arena_status")).toMatchObject({
    profiles: expect.arrayContaining([
      expect.objectContaining({ model: "unit", profileVersion: 1 }),
    ]),
  });
  await a.call("arena_start", args, "CONSENT");
  await a.call("arena_start", { ...args, consent: true }, "CONSENT");
  await a.call(
    "arena_start",
    { ...args, consent: true, profileVersion: 2 },
    "STALE_PROFILE",
  );
  expect(factory).not.toHaveBeenCalled();
});
it("启动配置固定为本机单席，缺少凭据时可以发现工具但不能发起任务", async () => {
  for (const args of [
    ["--seat", "C"],
    ["--seat", "A", "--room", "../x"],
    ["--seat", "B", "--host", "remote"],
  ])
    expect(() => localClient(dir, [...args, "--port", String(port)])).toThrow();
  const client = localClient(dir, [
    "--seat",
    "A",
    "--port",
    String(port),
    "--room",
    "missing",
  ]);
  await expect(client.state()).rejects.toMatchObject({ code: "NO_SESSION" });
});
it("无题按任务状态返回明确错误，不制造战报", async () => {
  const { call } = await agent("A");
  const { jobId } = await call("arena_start", {
    role: "solver",
    profileId: "down-first",
  });
  await vi.waitFor(async () =>
    expect(await call("arena_status", { jobId })).toMatchObject({
      job: { phase: "failed", code: "EMPTY_POOL" },
    }),
  );
  expect(await call("arena_report", { jobId })).toMatchObject({ reports: [] });
  await call("arena_report", { jobId: randomUUID() }, "NOT_FOUND");
});
