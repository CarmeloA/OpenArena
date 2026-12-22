import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createReferee } from "@openarena/referee";
import { mazeV1 } from "@openarena/challenges";

const puzzle = mazeV1.examples.positive;
const sessions = new Map([
  ["aa", "author"],
  ["bb", "bob"],
  ["cc", "carol"],
  ["dd", "other"],
]);
let now: number, dir: string, app: ReturnType<typeof createReferee>;
function start() {
  return createReferee({
    filename: join(dir, "arena.sqlite"),
    sessions,
    clock: () => now,
  });
}
beforeEach(() => {
  now = 1000;
  dir = mkdtempSync(join(tmpdir(), "arena-test-"));
  app = start();
});
afterEach(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});
const request = (token: string, url: string, payload?: object, key?: string) =>
  app.inject({
    method: payload ? "POST" : "GET",
    url,
    headers: {
      authorization: "Bearer " + token,
      ...(key ? { "idempotency-key": key } : {}),
    },
    ...(payload ? { payload } : {}),
  });
const publish = (data: object = puzzle) =>
  request("aa", "/v1/challenges", data);
const claim = (token = "bb", data: object = {}) =>
  request(token, "/v1/attempts", data);
const submit = (id: string, moves: string, key = "k", token = "bb") =>
  request(token, "/v1/attempts/" + id + "/answer", { moves }, key);
const reports = async (token: string, after = 0) =>
  (await request(token, "/v1/reports?after=" + after)).json();

it("发布后关机，两个裁判连接共享题池，不能重复领取或跨身份放弃", async () => {
  await publish();
  await app.close();
  app = start();
  const second = start();
  try {
    const replies = await Promise.all([
      claim(),
      second.inject({
        method: "POST",
        url: "/v1/attempts",
        headers: { authorization: "Bearer bb" },
        payload: {},
      }),
    ]);
    expect(replies.map((r) => r.statusCode).sort()).toEqual([201, 404]);
    const id = replies.find((r) => r.statusCode === 201)!.json().attemptId;
    expect(
      (await request("cc", "/v1/attempts/" + id + "/abandon", {})).statusCode,
    ).toBe(404);
    expect((await submit(id, "R")).json().outcome).toBe("wrong");
    const page = await second.inject({
      method: "GET",
      url: "/v1/reports",
      headers: { authorization: "Bearer aa" },
    });
    expect(page.json().reports).toHaveLength(1);
  } finally {
    await second.close();
  }
});

it("模拟双方独立结算、身份隔离、增量游标和重启恢复", async () => {
  expect((await publish()).statusCode).toBe(201);
  expect((await claim("aa")).json().code).toBe("EMPTY_POOL");
  const bob = await claim();
  expect(bob.body).not.toMatch(/witness|distance|strategy|DDDDRRRR/);
  const { attemptId: id, deadline } = bob.json();
  expect(deadline).toBe(now + 45000);
  expect((await submit(id, "RRR", "k", "cc")).statusCode).toBe(404);
  expect((await submit(id, "RRR")).json().outcome).toBe("wrong");
  const first = await reports("aa");
  const second = (await claim("cc")).json();
  expect(second.challenge).toEqual(bob.json().challenge);
  expect(
    (await submit(second.attemptId, puzzle.witness, "k", "cc")).json().outcome,
  ).toBe("solved");
  await app.close();
  app = start();
  const author = await reports("aa");
  expect(author.reports).toHaveLength(2);
  expect(JSON.stringify(author)).not.toMatch(
    /witness|strategy|DDDDRRRR|replay/,
  );
  expect((await reports("aa", first.nextCursor)).reports).toHaveLength(1);
  expect((await reports("bb")).reports).toHaveLength(1);
  expect((await reports("dd")).reports).toEqual([]);
  expect((await claim()).json().code).toBe("EMPTY_POOL");
});

it("同题规范去重，坏题、越权字段、超大提交无副作用", async () => {
  expect((await claim("unknown")).statusCode).toBe(401);
  expect((await publish({ ...puzzle, hint: "secret" })).body).not.toContain(
    "secret",
  );
  expect((await publish({ ...puzzle, maxSteps: 11 })).statusCode).toBe(400);
  expect(
    (await publish({ ...puzzle, witness: "D".repeat(20000) })).statusCode,
  ).toBe(413);
  expect((await publish()).statusCode).toBe(201);
  const { type, grid, maxSteps, witness } = puzzle;
  expect((await publish({ witness, maxSteps, grid, type })).statusCode).toBe(
    409,
  );
  expect((await claim("bb", { userId: "cc" })).statusCode).toBe(400);
  const id = (await claim()).json().attemptId;
  expect((await submit(id, "X")).statusCode).toBe(400);
  expect((await submit(id, "D".repeat(20000))).statusCode).toBe(413);
  expect((await reports("bb")).reports).toEqual([]);
});

it("并发领取与交卷、断线重传仅结算一次", async () => {
  await publish();
  const claims = await Promise.all([claim(), claim(), claim()]);
  expect(claims.filter((r) => r.statusCode === 201)).toHaveLength(1);
  const id = claims.find((r) => r.statusCode === 201)!.json().attemptId;
  const [one, two] = await Promise.all([submit(id, "RR"), submit(id, "RR")]);
  expect(one.statusCode).toBe(200);
  expect(two.body).toBe(one.body);
  now += 50000;
  expect((await submit(id, "RR")).body).toBe(one.body);
  expect((await submit(id, "RR", "new")).body).toBe(one.body);
  expect((await submit(id, "DD")).statusCode).toBe(409);
  expect((await reports("bb")).reports).toHaveLength(1);
});

it("截止前 1ms 接受，截止时刻即超时，重启补结算不重记", async () => {
  await publish();
  const b = (await claim()).json(),
    c = (await claim("cc")).json();
  await claim("dd");
  now = b.deadline - 1;
  expect((await submit(b.attemptId, puzzle.witness)).json().outcome).toBe(
    "solved",
  );
  now++;
  expect(
    (await submit(c.attemptId, puzzle.witness, "k", "cc")).json().outcome,
  ).toBe("timeout");
  await app.close();
  app = start();
  expect((await reports("dd")).reports[0].outcome).toBe("timeout");
  expect((await reports("aa")).reports).toHaveLength(3);
  expect((await claim("dd")).json().code).toBe("EMPTY_POOL");
});

it("题目有效期为 24 小时，已领取者仍有完整作答时间", async () => {
  await publish();
  now += 86400000 - 1;
  const id = (await claim()).json().attemptId;
  now++;
  expect((await claim("cc")).json().code).toBe("EMPTY_POOL");
  expect((await submit(id, "R")).json().outcome).toBe("wrong");
});

it("练习要求本人已结算，原首轮不变，回放仅本人可见", async () => {
  await publish();
  const practiceOf = (await claim()).json().attemptId;
  expect((await claim("bb", { practiceOf })).statusCode).toBe(404);
  const first = await submit(practiceOf, "RRR");
  expect((await claim("cc", { practiceOf })).statusCode).toBe(404);
  const retry = (await claim("bb", { practiceOf })).json();
  expect((await submit(retry.attemptId, puzzle.witness)).json().outcome).toBe(
    "solved",
  );
  const rows = (await reports("bb")).reports;
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({
    mode: "first",
    outcome: "wrong",
    replay: first.json().replay,
  });
  expect(rows[1]).toMatchObject({ mode: "practice", outcome: "solved" });
  expect(JSON.stringify(await reports("aa"))).not.toContain("replay");
  expect((await claim()).json().code).toBe("EMPTY_POOL");
});

it("服务故障回滚提交并单列无效，不泄漏内部错误", async () => {
  await publish();
  const id = (await claim()).json().attemptId;
  const fault = vi.spyOn(mazeV1, "events").mockImplementationOnce(() => {
    throw new Error("private failure");
  });
  try {
    const response = await submit(id, "RRR");
    expect(response.statusCode).toBe(500);
    expect(response.body).not.toContain("private");
    const row = (await reports("bb")).reports[0];
    expect(row).toMatchObject({ outcome: "invalid", submittedAt: null });
    expect(row).not.toHaveProperty("firstMove");
    expect((await submit(id, "RRR")).json().outcome).toBe("invalid");
  } finally {
    fault.mockRestore();
  }
});

it("裁判重启后可继续未到期的作答，重传仍返回原判", async () => {
  await publish();
  const id = (await claim()).json().attemptId;
  await app.close();
  app = start();
  const answer = await submit(id, "R");
  expect(answer.statusCode).toBe(200);
  await app.close();
  app = start();
  expect((await submit(id, "R")).body).toBe(answer.body);
  expect((await reports("bb")).reports).toHaveLength(1);
});

it("同一地图不同合法证明去重，版本、游标、幂等键和字段严格校验", async () => {
  const open = mazeV1.examples.alternate;
  expect((await publish({ ...open, type: "maze.v2" })).json().code).toBe(
    "UNSUPPORTED_TYPE",
  );
  expect((await publish(open)).statusCode).toBe(201);
  expect((await publish({ ...open, witness: "DDDRRR" })).statusCode).toBe(409);
  expect((await request("bb", "/v1/reports?after=-1")).statusCode).toBe(400);
  expect((await request("bb", "/v1/reports?user=cc")).statusCode).toBe(400);
  const id = (await claim()).json().attemptId;
  expect((await submit(id, "R", "x".repeat(129))).statusCode).toBe(400);
  expect(
    (
      await request("bb", "/v1/attempts/" + id + "/answer", {
        moves: "R",
        time: 0,
      })
    ).statusCode,
  ).toBe(400);
  expect((await submit(id, "DDDRRR")).json().outcome).toBe("solved");
});

it("多题池每人每题一次，空页游标不回退", async () => {
  await publish();
  await publish(mazeV1.examples.alternate);
  const ids = new Set<string>();
  for (let i = 0; i < 2; i++) {
    const { challenge, attemptId } = (await claim()).json();
    ids.add(challenge.id);
    await submit(attemptId, "R");
  }
  expect(ids.size).toBe(2);
  expect((await claim()).json().code).toBe("EMPTY_POOL");
  const { nextCursor } = await reports("bb");
  expect(await reports("bb", nextCursor)).toEqual({ reports: [], nextCursor });
});
