import { plan, headline, resultFor, liveJob } from "../apps/web/src/flow.js";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { createLocal } from "../apps/local/src/index.js";
import { makeAdapter } from "../apps/local/src/runner.js";
import {
  defaultStrategy,
  emptyInstruction,
  type State,
} from "@openarena/strategy";
import { ArenaError } from "@openarena/protocol";
import { ScriptAdapter } from "@openarena/adapters";
import Fastify from "fastify";
import { mazeV1 } from "@openarena/challenges";

let app: Awaited<ReturnType<typeof createLocal>>, dir: string;
const tokens = { A: "user-a", B: "user-b" };
const origin = "http://127.0.0.1:4397";
const profile = {
  name: "个人配置",
  model: "local",
  endpoint: "http://localhost:4321/v1",
  keyRef: "",
  timeout: 5,
  calls: 2,
};
const factory = vi.fn(makeAdapter);
const boot = () => createLocal({ dir, origin, tokens, factory });
const req = (user: keyof typeof tokens, path: string, data?: object) =>
  app.inject({
    method: data ? "POST" : "GET",
    url: "/local/" + path,
    headers: {
      host: "127.0.0.1:4397",
      origin,
      authorization: "Bearer " + tokens[user],
    },
    ...(data ? { payload: data } : {}),
  });
const state = async (u: keyof typeof tokens) =>
  (await req(u, "state")).json<State>();
const start = (
  u: keyof typeof tokens,
  role: "author" | "solver",
  extra: object = {},
) =>
  req(u, "jobs", {
    role,
    profileId: "down-first",
    profileVersion: 1,
    note: emptyInstruction(),
    manual: false,
    consent: false,
    ...extra,
  });
async function idle(u: keyof typeof tokens) {
  await vi.waitFor(async () => expect((await state(u)).busy).toBe(false), {
    interval: 10,
  });
  return state(u);
}
async function publish() {
  expect(
    (
      await start("A", "author", {
        note: { ...emptyInstruction(), text: "A的私人陷阱" },
      })
    ).statusCode,
  ).toBe(202);
  expect((await idle("A")).jobs[0]?.phase).toBe("published");
}
it("从本机任务经过 HTTP 测试服务到裁判，两次出题一次解题，全程无脚本降级", async () => {
  const provider = Fastify({ logger: false });
  const bodies: string[] = [];
  provider.get("/v1/models", async () => ({ data: [{ id: "local" }] }));
  provider.post("/v1/chat/completions", async (req) => {
    bodies.push(JSON.stringify(req.body));
    const data = [
      mazeV1.examples.negative,
      mazeV1.examples.positive,
      { moves: "DDDDRRRRUUUU" },
    ][bodies.length - 1];
    return { choices: [{ message: { content: JSON.stringify(data) } }] };
  });
  const endpoint =
    (await provider.listen({ host: "127.0.0.1", port: 0 })) + "/v1";
  try {
    for (const u of ["A", "B"] as const) {
      const { id } = (
        await req(u, "profiles", { profile: { ...profile, endpoint } })
      ).json();
      await start(u, u === "A" ? "author" : "solver", {
        profileId: id,
        consent: true,
        note: { ...emptyInstruction(), text: u + " 专属指导" },
      });
      await idle(u);
    }
    expect(bodies).toHaveLength(3);
    expect(bodies[1]).toContain("证明第");
    expect(bodies[2]).toContain("B 专属指导");
    expect(bodies[2]).not.toMatch(/A 专属指导|witness|DDDDRRRR/);
    expect((await state("B")).reports[0]).toMatchObject({
      authorCapability: "http",
      capability: "http",
      outcome: "solved",
    });
  } finally {
    await provider.close();
  }
});
it("后台任务不依赖浏览器长连接，关闭请求后仍可结算", async () => {
  await publish();
  let release!: () => void;
  const paused = new Promise<void>((resolve) => {
    release = resolve;
  });
  const adapter = new ScriptAdapter("down-first");
  const solve = adapter.solve.bind(adapter);
  const spy = vi.spyOn(adapter, "solve").mockImplementation(async (...args) => {
    await paused;
    return solve(...args);
  });
  factory.mockImplementation(() => adapter);
  const res = await start("B", "solver");
  expect(res.statusCode).toBe(202);
  try {
    await vi.waitFor(() => expect(spy).toHaveBeenCalledOnce());
  } finally {
    release();
  }
  await vi.waitFor(async () =>
    expect((await state("A")).reports[0]?.outcome).toBe("solved"),
  );
  expect((await state("B")).reports[0]?.read).toBe(false);
});
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "oa-m2-"));
  factory.mockReset().mockImplementation(makeAdapter);
  app = await boot();
});
afterEach(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

it("身份隔离、关页后后台结算、仅本人回放、战报未读与已读跨进程重开", async () => {
  await publish();
  await start("B", "solver", {
    profileId: "right-first",
    note: { ...emptyInstruction(), text: "B的私人策略" },
  });
  const b = await idle("B"),
    a = await state("A");
  expect(b.reports[0]).toMatchObject({
    outcome: "wrong",
    read: false,
    key: { step: 1, remaining: 11, required: 13 },
  });
  expect(b.reports[0]?.replay).toHaveLength(3);
  expect(JSON.stringify(b)).not.toMatch(/witness|DDDDRRRR|A的私人陷阱/);
  expect(JSON.stringify(a)).not.toMatch(/witness|DDDDRRRR|B的私人策略|replay/);
  const count = factory.mock.calls.length;
  await app.close();
  app = await boot();
  expect((await state("A")).reports[0]?.read).toBe(false);
  expect((await req("A", "read", { seq: a.reports[0]!.seq })).statusCode).toBe(
    200,
  );
  await app.close();
  app = await boot();
  expect((await state("A")).reports[0]?.read).toBe(true);
  expect((await state("B")).reports[0]?.read).toBe(false);
  expect(factory).toHaveBeenCalledTimes(count);
  await start("B", "solver", { practiceOf: b.reports[0]!.attemptId });
  const retry = await idle("B");
  expect(retry.reports.map((r) => [r.mode, r.outcome])).toEqual([
    ["practice", "solved"],
    ["first", "wrong"],
  ]);
  expect(
    (await start("A", "solver", { practiceOf: b.reports[0]!.attemptId }))
      .statusCode,
  ).toBe(400);
});
it("检查 Origin、Host、会话和专属凭据引用，拒绝身份注入", async () => {
  const headers = {
    host: "127.0.0.1:4397",
    origin,
    authorization: "Bearer " + tokens.A,
  };
  for (const override of [
    { origin: "http://other" },
    { host: "other" },
    { origin: "" },
  ]) {
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/local/jobs",
          headers: { ...headers, ...override },
          payload: {},
        })
      ).statusCode,
    ).toBe(403);
  }
  expect(
    (await app.inject({ url: "/local/state", headers: { host: headers.host } }))
      .statusCode,
  ).toBe(401);
  expect((await start("B", "solver", { user: "A" })).statusCode).toBe(400);
  expect(
    (
      await req("B", "profiles", {
        profile: { ...profile, keyRef: "OPENARENA_A_MODEL_KEY" },
      })
    ).statusCode,
  ).toBe(400);
  expect(
    (await req("B", "profiles", { profile: { ...profile, key: "secret" } }))
      .statusCode,
  ).toBe(400);
});
it("领取后手动补充；单机互斥、越权控制和截止后追加都被拒绝", async () => {
  await publish();
  const { id } = (await start("B", "solver", { manual: true })).json();
  await vi.waitFor(async () =>
    expect((await state("B")).jobs[0]?.phase).toBe("waiting"),
  );
  expect((await start("A", "author")).statusCode).toBe(409);
  expect((await req("A", "control", { id })).statusCode).toBe(404);
  await req("B", "strategy", {
    ...defaultStrategy(),
    solver: { ...emptyInstruction(), text: "新策略" },
  });
  await req("B", "control", { id, text: "先向右" });
  const b = await idle("B");
  expect(b.reports[0]?.outcome).toBe("wrong");
  expect(b.jobs[0]?.snapshot.strategyVersion).toBe(1);
  expect(b.jobs[0]?.snapshot.guide.layers.at(-1)?.source).toBe("supplement");
  expect(b.version).toBe(2);
  expect((await req("B", "control", { id, text: "先向下" })).statusCode).toBe(
    404,
  );
});
it("强制条件冲突不占题，命中违规首步会拒答并保留原因", async () => {
  await publish();
  await req("B", "strategy", {
    ...defaultStrategy(),
    common: { ...emptyInstruction(), hard: { first: "R" } },
  });
  expect(
    (
      await start("B", "solver", {
        note: { ...emptyInstruction(), hard: { first: "L" } },
      })
    ).json().code,
  ).toBe("CONFLICT");
  expect((await state("B")).jobs).toHaveLength(0);
  await start("B", "solver");
  const b = await idle("B");
  expect(b.jobs[0]).toMatchObject({ phase: "failed", code: "CONSTRAINT" });
  expect(b.jobs[0]?.error).toMatch(/第 1 步/);
  expect(b.reports[0]).toMatchObject({
    submittedAt: null,
    outcome: "abandoned",
  });
});
it("HTTP 选手需要本次同意，探测失败不领取、不降级为脚本", async () => {
  await publish();
  const { id } = (await req("B", "profiles", { profile })).json();
  expect((await start("B", "solver", { profileId: id })).json().code).toBe(
    "CONSENT",
  );
  factory.mockImplementationOnce(() => ({
    ...new ScriptAdapter("down-first"),
    probe: async () => {
      throw new ArenaError("MODEL", "不可用");
    },
    generateChallenge: vi.fn(),
    solve: vi.fn(),
  }));
  await start("B", "solver", { profileId: id, consent: true });
  const b = await idle("B");
  expect(b.jobs[0]?.code).toBe("MODEL");
  expect(b.reports).toHaveLength(0);
  await start("B", "solver");
  expect((await idle("B")).reports[0]?.mode).toBe("first");
});
it("配置版本锁定，选手元数据分角色，私人信息不写入裁判", async () => {
  factory.mockImplementation(() => new ScriptAdapter("down-first"));
  const { id } = (await req("A", "profiles", { profile })).json();
  await start("A", "author", {
    profileId: id,
    consent: true,
    note: { ...emptyInstruction(), text: "私人参考" },
  });
  await idle("A");
  await req("A", "profiles", { profile: { ...profile, name: "新版本" }, id });
  expect(
    (await start("A", "author", { profileId: id, consent: true })).json().code,
  ).toBe("STALE_PROFILE");
  await start("B", "solver");
  const b = await idle("B"),
    a = await state("A");
  expect(b.reports[0]).toMatchObject({
    authorCapability: "http",
    capability: "script",
  });
  expect(a.profiles.find((p) => p.id === id)?.version).toBe(2);
  expect(a.jobs[0]?.snapshot.profile).toMatchObject({
    version: 1,
    name: "个人配置",
  });
  expect(JSON.stringify(b)).not.toMatch(/私人参考|个人配置|新版本/);
  const db = new DatabaseSync(join(dir, "referee.sqlite"), { readOnly: true });
  try {
    for (const t of ["challenges", "attempts", "users", "events"])
      expect(
        JSON.stringify(db.prepare("SELECT * FROM " + t).all()),
      ).not.toMatch(/私人参考|个人配置|localhost/);
  } finally {
    db.close();
  }
});
it("用户主动取消与答错分开，放弃仅计入一次首轮", async () => {
  await publish();
  const { id } = (await start("B", "solver", { manual: true })).json();
  await vi.waitFor(async () =>
    expect((await state("B")).jobs[0]?.phase).toBe("waiting"),
  );
  await req("B", "control", { id });
  const b = await idle("B");
  expect(b.jobs[0]?.phase).toBe("cancelled");
  expect(b.reports[0]?.outcome).toBe("abandoned");
  await start("B", "solver");
  expect((await idle("B")).jobs[0]?.code).toBe("EMPTY_POOL");
});
it("SSE 重连只补拉新事件，无策略正文或对方事件", async () => {
  const cursor = (await state("A")).cursor;
  await req("B", "strategy", defaultStrategy());
  await req("A", "strategy", {
    ...defaultStrategy(),
    common: { ...emptyInstruction(), text: "private" },
  });
  const url = await app.listen({ host: "127.0.0.1", port: 0 });
  const port = Number(new URL(url).port);
  const { request } = await import("node:http");
  const chunk = await new Promise<string>((resolve, reject) => {
    const r = request(
      {
        hostname: "127.0.0.1",
        port,
        path: "/local/events?after=" + cursor,
        headers: {
          host: new URL(origin).host,
          origin,
          authorization: "Bearer " + tokens.A,
        },
      },
      (res) => {
        let raw = "";
        res.on("data", (data) => {
          raw += data;
          if (raw.includes("data: ")) {
            res.destroy();
            resolve(raw);
          }
        });
      },
    );
    r.on("error", reject);
    r.end();
  });
  expect(chunk).toContain("id: " + (cursor + 1));
  expect(chunk).not.toContain("private");
  expect(chunk.match(/data: /g)).toHaveLength(1);
});
it("在旧裁判库上迁移，不重写已有模拟记录", async () => {
  await app.close();
  const old = join(dir, "v1");
  const { mkdirSync } = await import("node:fs");
  mkdirSync(old);
  const db = new DatabaseSync(join(old, "referee.sqlite"));
  db.exec(readFileSync("apps/referee/migrations/001_initial.sql", "utf8"));
  db.exec(
    "INSERT INTO users VALUES('A'),('B'); INSERT INTO challenges VALUES('c','A','maze.v1',1,'key','{}','{}','expired',0,1); INSERT INTO attempts(id,challenge_id,solver,mode,profile,capability,claimed_at,deadline) VALUES('t','c','B','first','v1','script',1,2)",
  );
  db.close();
  app = await createLocal({ dir: old, origin, tokens });
  expect((await state("B")).reports[0]).toMatchObject({
    player: "v1",
    outcome: "timeout",
    capability: "script",
    authorCapability: "script",
  });
});
it("极简流程保留首轮和原指导，练习成功不改写防守结果", async () => {
  await publish();
  expect((await req("B", "match")).json()).toEqual({ role: "solver" });
  await start("B", "solver", {
    note: { ...emptyInstruction(), text: "先向右探索" },
  });
  const first = await idle("B");
  const r = first.reports[0]!,
    job = first.jobs[0]!;
  expect(headline(resultFor(job, first.reports)!)).toBe("未能破解");
  const next = plan("solver", { r, job, change: true });
  expect(next.player).toBe("follow");
  expect(next.note.text).toBe("先向右探索");
  expect(next.practice).toBe(r.attemptId);
  await start("B", "solver", {
    practiceOf: next.practice,
    note: { ...next.note, text: "先向下探索" },
  });
  const second = await idle("B");
  expect(liveJob(second.jobs)).toBeUndefined();
  expect(headline(resultFor(second.jobs[0]!, second.reports)!)).toBe(
    "破解成功",
  );
  const author = await state("A");
  expect(headline(resultFor(author.jobs[0]!, author.reports)!)).toBe(
    "防守成功",
  );
  expect(
    plan("solver", {
      r: second.reports[0]!,
      job: second.jobs[0]!,
      change: false,
    }).practice,
  ).toBe(r.attemptId);
  expect(
    plan("author", {
      r: author.reports[0]!,
      job: author.jobs[0]!,
      change: false,
    }).practice,
  ).toBeUndefined();
});
