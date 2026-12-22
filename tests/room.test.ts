import { mkdtempSync, rmSync, readFileSync, renameSync } from "node:fs";
import { createServer as httpServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { prepareRoom } from "@openarena/referee/room";
import { mazeV1 } from "@openarena/challenges";
import {
  parseAttempt,
  parseReports,
  isPrivateHost,
  type Connection,
  type Invitation,
} from "@openarena/protocol/room";
import {
  connect,
  Remote,
  secret,
  transmit,
  type Transport,
} from "../apps/local/src/remote.js";
import { createLocal } from "../apps/local/src/index.js";
import { makeAdapter } from "../apps/local/src/runner.js";
import { emptyInstruction, type State } from "@openarena/strategy";

const host = "127.0.0.1";
let dir: string,
  port: number,
  server: Awaited<ReturnType<typeof prepareRoom>>,
  a: Remote,
  b: Remote;
const locals = new Set<Awaited<ReturnType<typeof createLocal>>>();
const dbPath = () => join(dir, "host", "arena.sqlite");
const header = (key: string) => ({ "idempotency-key": key });
const puzzle = mazeV1.examples.positive;
async function freePort() {
  const socket = createServer();
  await new Promise<void>((done) => socket.listen(0, host, done));
  const addr = socket.address();
  if (!addr || typeof addr === "string") throw Error();
  await new Promise<void>((done) => socket.close(() => done()));
  return addr.port;
}
async function boot() {
  server = await prepareRoom(join(dir, "host"), "test", host, port);
  await server.app.listen({ host, port });
}
async function pair() {
  const clients = await Promise.all(
    server.invitations.map((i) => connect(join(dir, i.seat), i)),
  );
  a = new Remote(clients[0]!);
  b = new Remote(clients[1]!);
}
const publish = () => a.call("/v1/challenges", puzzle, header("publish"));
const claim = async (key = "claim") =>
  parseAttempt((await b.call("/v1/attempts", {}, header(key))).data);
const answer = (id: string, moves: string, key = "answer") =>
  b.call("/v1/attempts/" + id + "/answer", { moves }, header(key));
const reports = async (c: Remote, after = 0) =>
  parseReports((await c.call("/v1/reports?after=" + after)).data);
async function local(
  connection: Connection,
  transport: Transport = transmit,
  factory = makeAdapter,
) {
  const app = await createLocal({
    dir: join(dir, connection.seat),
    tokens: { [connection.seat]: "browser-" + connection.seat },
    origin: "http://127.0.0.1:4397",
    remote: new Remote(connection, transport),
    factory,
  });
  locals.add(app);
  const request = (path: string, data?: object, who = connection.seat) =>
    app.inject({
      url: "/local/" + path,
      method: data ? "POST" : "GET",
      headers: {
        host: "127.0.0.1:4397",
        origin: "http://127.0.0.1:4397",
        authorization: "Bearer browser-" + who,
      },
      ...(data ? { payload: data } : {}),
    });
  const state = async () => (await request("state")).json<State>();
  return {
    request,
    state,
    close: async () => {
      await app.close();
      locals.delete(app);
    },
    idle: async () => {
      await vi.waitFor(async () => expect((await state()).busy).toBe(false), {
        interval: 20,
        timeout: 3500,
      });
      return state();
    },
  };
}
const solve = {
  role: "solver",
  note: { ...emptyInstruction(), text: "仅本地可见" },
  profileId: "down-first",
  manual: false,
  consent: false,
};
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "oa-room-"));
  port = await freePort();
  await boot();
});
afterEach(async () => {
  for (const app of locals) await app.close();
  locals.clear();
  await server.app.close();
  rmSync(dir, { recursive: true, force: true });
});

it("邀请不能越房间、篡改身份、并发双兑或当会话使用", async () => {
  const invite = server.invitations[0]!;
  const { room, token } = invite;
  const joinRoom = (session: string, patch = {}) =>
    transmit(
      room,
      "/v1/join",
      {},
      { roomId: room.id, token, session, ...patch },
    );
  expect(
    (await joinRoom(secret(), { roomId: crypto.randomUUID() })).status,
  ).toBe(403);
  expect((await joinRoom(secret(), { seat: "B" })).status).toBe(403);
  expect(
    (await transmit(room, "/v1/reports", { authorization: "Bearer " + token }))
      .status,
  ).toBe(401);
  const [first, second] = await Promise.all([
    joinRoom(secret()),
    joinRoom(secret()),
  ]);
  expect([first.status, second.status].sort()).toEqual([200, 403]);
  await expect(connect(join(dir, "other"), invite)).rejects.toMatchObject({
    code: "INVITE",
  });
  const rows = new DatabaseSync(dbPath(), { readOnly: true });
  try {
    expect(
      JSON.stringify(rows.prepare("SELECT * FROM room_seats").all()),
    ).not.toContain(token);
  } finally {
    rows.close();
  }
});
it("入房已提交但确认丢失，原客户端恢复会话，其他设备不能再兑换", async () => {
  const path = join(dir, "A");
  const invite = server.invitations[0]!;
  const original = await connect(path, invite);
  // Reproduce the on-disk state immediately before the final rename.
  renameSync(join(path, "connection.json"), join(path, "joining.json"));
  await server.app.close();
  await boot();
  expect(await connect(path, invite)).toEqual(original);
  expect(await connect(path)).toEqual(original);
  await expect(connect(join(dir, "copy"), invite)).rejects.toMatchObject({
    code: "INVITE",
  });
});
it("过期邀请不能兑换，重启只给尚未入房的席位补发", async () => {
  const [ia, ib] = server.invitations as [Invitation, Invitation];
  const member = await connect(join(dir, "A"), ia);
  const db = new DatabaseSync(dbPath());
  db.prepare("UPDATE room_seats SET expires=0 WHERE seat='B'").run();
  db.close();
  await expect(connect(join(dir, "B"), ib)).rejects.toMatchObject({
    code: "INVITE",
  });
  await server.app.close();
  await boot();
  expect(server.invitations.map((i) => i.seat)).toEqual(["B"]);
  expect(server.invitations[0]!.token).not.toBe(ib.token);
  await connect(join(dir, "B"), server.invitations[0]!);
  expect((await new Remote(member).call("/v1/me")).data).toMatchObject({
    seat: "A",
  });
});
it("HTTPS 证书、会话、题池、战报和本机接口按房间隔离", async () => {
  await pair();
  await publish();
  const other = await prepareRoom(
    join(dir, "else"),
    "else",
    host,
    await freePort(),
  );
  await other.app.listen({ host, port: other.room.port });
  try {
    const c = new Remote(await connect(join(dir, "c"), other.invitations[1]!));
    await expect(
      c.call("/v1/attempts", {}, header("claim")),
    ).rejects.toMatchObject({ code: "EMPTY_POOL" });
    await expect(
      new Remote({ ...a.connection, room: other.room }).call("/v1/me"),
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      new Remote({
        ...a.connection,
        room: { ...other.room, cert: server.room.cert },
      }).call("/v1/me"),
    ).rejects.toMatchObject({ code: "OFFLINE" });
    await expect(b.call("/local/state")).rejects.toMatchObject({ status: 404 });
    await expect(
      a.call("/v1/attempts", {}, header("self")),
    ).rejects.toMatchObject({ code: "EMPTY_POOL" });
    const ticket = await claim();
    expect(JSON.stringify(ticket)).not.toMatch(/witness|DDDDRRRR|proof_json/);
    await expect(
      a.call(
        "/v1/attempts/" + ticket.attemptId + "/answer",
        { moves: "D" },
        header("x"),
      ),
    ).rejects.toMatchObject({ status: 404 });
    await answer(ticket.attemptId, "R");
    expect((await reports(c)).reports).toEqual([]);
    expect((await reports(a)).reports[0]).not.toHaveProperty("replay");
    expect((await reports(b)).reports[0]?.replay).toHaveLength(2);
  } finally {
    await other.app.close();
  }
});
it("只接受私网或回环，拒绝跨来源浏览器、本机冒名和额外字段", async () => {
  expect(
    ["0.0.0.0", "8.8.8.8", "localhost", "172.32.0.2", "::"].some(isPrivateHost),
  ).toBe(false);
  expect(
    ["127.0.0.1", "192.168.0.2", "10.0.0.2", "172.16.0.2"].every(isPrivateHost),
  ).toBe(true);
  await pair();
  await expect(
    a.call("/v1/me", undefined, { origin: "http://untrusted" }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(a.call("/v1/challenges", puzzle)).rejects.toMatchObject({
    code: "BAD_KEY",
  });
  await expect(
    a.call("/v1/attempts", { solver: "B" }, header("x")),
  ).rejects.toMatchObject({ code: "BAD_CLAIM" });
  const client = await local(a.connection);
  expect((await client.request("state", undefined, "B")).statusCode).toBe(401);
  const raw = JSON.stringify(await client.state());
  for (const value of [
    a.connection.session,
    b.connection.session,
    server.room.cert,
    server.invitations[0]!.token,
  ])
    expect(raw).not.toContain(value);
});
it("两端通过各自 HTTP 测试服务对战，凭据、模型和指导不进入裁判请求或对方页面", async () => {
  await pair();
  const wire: string[] = [];
  const record: Transport = async (...args) => {
    wire.push(JSON.stringify(args.slice(1)));
    return transmit(...args);
  };
  const author = await local(a.connection, record);
  const solver = await local(b.connection, record);
  for (const seat of ["A", "B"] as const) {
    const client = seat === "A" ? author : solver;
    const model = "private-model-" + seat;
    const keyRef = "OPENARENA_" + seat + "_ROOM_KEY";
    const key = "stub-value-" + seat;
    vi.stubEnv(keyRef, key);
    const inputs: string[] = [];
    const provider = httpServer(async (req, res) => {
      if (req.headers.authorization !== "Bearer " + key)
        return res.writeHead(401).end();
      if (req.url === "/v1/models")
        return res.end(JSON.stringify({ data: [{ id: model }] }));
      let body = "";
      req.setEncoding("utf8");
      for await (const chunk of req) body += chunk;
      inputs.push(body);
      const content = JSON.stringify(
        seat === "A" ? puzzle : { moves: puzzle.witness },
      );
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
    try {
      await new Promise<void>((done) => provider.listen(0, host, done));
      const addr = provider.address();
      if (!addr || typeof addr === "string") throw Error();
      const profile = {
        name: model,
        model,
        keyRef,
        endpoint: "http://127.0.0.1:" + addr.port + "/v1",
        timeout: 5,
        calls: 1,
      };
      const saved = await client.request("profiles", { profile });
      expect(saved.statusCode).toBe(200);
      const start = await client.request("jobs", {
        ...solve,
        role: seat === "A" ? "author" : "solver",
        consent: true,
        note: { ...emptyInstruction(), text: "private-note-" + seat },
        profileId: saved.json().id,
        profileVersion: 1,
      });
      expect(start.statusCode).toBe(202);
      const result = await client.idle();
      expect(result.jobs[0]?.phase).toBe(
        seat === "A" ? "published" : "settled",
      );
      expect(inputs).toHaveLength(1);
      expect(inputs[0]).toContain("private-note-" + seat);
      if (seat === "B") expect(inputs[0]).not.toMatch(/witness|private-note-A/);
      expect(JSON.stringify(result)).not.toMatch(/stub-value/);
    } finally {
      vi.unstubAllEnvs();
      provider.closeAllConnections();
      await new Promise<void>((done) => provider.close(() => done()));
    }
  }
  await author.request("sync", {});
  expect((await author.state()).reports[0]).toMatchObject({
    outcome: "solved",
    capability: "http",
    authorCapability: "http",
  });
  expect(JSON.stringify(await author.state())).not.toMatch(
    /private-model-B|private-note-B|OPENARENA_B_/,
  );
  expect(JSON.stringify(await solver.state())).not.toMatch(
    /private-model-A|private-note-A|OPENARENA_A_/,
  );
  expect(wire.join("")).not.toMatch(
    /private-model|private-note|stub-value|OPENARENA_|127\.0\.0\.1/,
  );
});
it("发布、领取、交卷并发重传，裁判重启后仍复用原租约和结算", async () => {
  await pair();
  const published = await Promise.all([publish(), publish()]);
  expect(published[0]!.data).toEqual(published[1]!.data);
  await expect(
    a.call("/v1/challenges", mazeV1.examples.alternate, header("publish")),
  ).rejects.toMatchObject({ code: "KEY_CONFLICT" });
  const [one, two] = await Promise.all([claim(), claim()]);
  expect(one).toEqual(two);
  await expect(
    b.call("/v1/attempts", { practiceOf: one.attemptId }, header("claim")),
  ).rejects.toMatchObject({ code: "KEY_CONFLICT" });
  const results = await Promise.all([
    answer(one.attemptId, "R"),
    answer(one.attemptId, "R"),
  ]);
  expect(results[0]!.data).toEqual(results[1]!.data);
  await server.app.close();
  await boot();
  expect(await claim()).toEqual(one);
  expect((await answer(one.attemptId, "R")).data).toEqual(results[0]!.data);
  await expect(answer(one.attemptId, "D")).rejects.toMatchObject({
    status: 409,
  });
  await expect(claim("different")).rejects.toMatchObject({
    code: "EMPTY_POOL",
  });
  const page = await reports(a);
  expect(page.reports).toHaveLength(1);
  expect(await reports(a, page.nextCursor)).toEqual({
    reports: [],
    nextCursor: page.nextCursor,
  });
  const db = new DatabaseSync(dbPath(), { readOnly: true });
  expect(
    db.prepare("SELECT COUNT(*) AS n FROM events WHERE kind='settled'").get()
      ?.n,
  ).toBe(1);
  db.close();
});

it.each(["before", "after"])(
  "交卷断线 %s，重启先补拉，再按原键重发且不重新推理",
  async (position) => {
    await pair();
    await publish();
    const keys: string[] = [],
      calls = vi.fn(makeAdapter);
    let down = false;
    const disconnect: Transport = async (...args) => {
      if (down) throw Error("test outage");
      if (args[1].endsWith("/answer")) {
        keys.push(args[2]["idempotency-key"]!);
        down = true;
        if (position === "after") await transmit(...args);
        throw Error("test outage");
      }
      return transmit(...args);
    };
    const client = await local(b.connection, disconnect, calls);
    expect((await client.request("jobs", solve)).statusCode).toBe(202);
    const offline = await client.idle();
    expect(offline.room).toMatchObject({ online: false, queued: 1 });
    expect(offline.jobs[0]?.phase).toBe("queued");
    expect(offline.reports).toHaveLength(0);
    expect((await client.request("jobs", solve)).statusCode).toBe(503);
    await client.close();
    const initial = calls.mock.calls.length;
    const recover = await local(
      b.connection,
      async (...args) => {
        if (args[1].endsWith("/answer")) keys.push(args[2]["idempotency-key"]!);
        return transmit(...args);
      },
      calls,
    );
    const state = await recover.state();
    expect(state.room).toMatchObject({ online: true, queued: 0 });
    expect(state.reports).toHaveLength(1);
    expect(state.reports[0]).toMatchObject({ read: false, outcome: "solved" });
    expect(state.jobs[0]?.phase).toBe("settled");
    expect(keys).toHaveLength(position === "before" ? 2 : 1);
    expect(new Set(keys).size).toBe(1);
    expect(calls).toHaveBeenCalledTimes(initial);
    const author = await reports(a);
    expect(author.reports).toHaveLength(1);
    expect(JSON.stringify(author)).not.toMatch(/仅本地可见|down-first|witness/);
  },
);
it("裁判离线启动仍能读缓存，过期答案不再发送，恢复后补超时", async () => {
  await pair();
  await publish();
  const fail: Transport = async (...args) => {
    if (args[1].endsWith("/answer")) throw Error();
    return transmit(...args);
  };
  const first = await local(b.connection, fail);
  await first.request("jobs", solve);
  const offline = await first.idle();
  expect(offline.room?.queued).toBe(1);
  await first.close();
  await server.app.close();
  const db = new DatabaseSync(dbPath());
  db.exec("UPDATE attempts SET deadline=claimed_at");
  db.close();
  const wire = vi.fn(transmit);
  const client = await local(b.connection, wire);
  expect((await client.state()).room?.online).toBe(false);
  await boot();
  await client.request("sync", {});
  expect((await client.state()).reports[0]?.outcome).toBe("timeout");
  expect(wire.mock.calls.some((args) => args[1].endsWith("/answer"))).toBe(
    false,
  );
});
it("战报跨越 100 条分页，重复补拉保留未读与练习标记", async () => {
  await pair();
  await publish();
  const first = await claim();
  await answer(first.attemptId, "R");
  // Reuse the same referee routes in-process to prepare a long authorized history.
  const headers = { authorization: "Bearer " + b.connection.session };
  for (let i = 0; i < 101; i++) {
    const lease = await server.app.inject({
      method: "POST",
      url: "/v1/attempts",
      headers: { ...headers, ...header("p" + i) },
      payload: { practiceOf: first.attemptId },
    });
    expect(lease.statusCode).toBe(201);
    const result = await server.app.inject({
      method: "POST",
      url: "/v1/attempts/" + lease.json().attemptId + "/answer",
      headers: { ...headers, ...header("s" + i) },
      payload: { moves: "D" },
    });
    expect(result.statusCode).toBe(200);
  }
  const client = await local(a.connection);
  const list = await client.state();
  expect(list.reports).toHaveLength(102);
  expect(list.reports.filter((r) => r.mode === "first")).toHaveLength(1);
  await client.request("read", { seq: list.reports[0]!.seq });
  await Promise.all([client.request("sync", {}), client.request("sync", {})]);
  const final = await client.state();
  expect(final.reports.filter((r) => !r.read)).toHaveLength(101);
  expect(final.room?.cursor).toBe(list.reports[0]!.seq);
  expect(
    readFileSync(join(dir, "host", "A.invite.json"), "utf8"),
  ).not.toContain(a.connection.session);
});
it("推荐角色按本人可领取题目判断，不占题、不重置首轮", async () => {
  await pair();
  const role = async (peer: Remote) => (await peer.call("/v1/match")).data;
  expect(await role(b)).toEqual({ role: "author" });
  await publish();
  expect(await role(a)).toEqual({ role: "author" });
  const client = await local(b.connection);
  expect((await client.request("match")).json()).toEqual({ role: "solver" });
  expect(await role(b)).toEqual({ role: "solver" });
  const lease = await claim();
  expect(await role(b)).toEqual({ role: "author" });
  await answer(lease.attemptId, "R");
  expect(await role(b)).toEqual({ role: "author" });
  expect((await reports(a)).reports).toHaveLength(1);
});
