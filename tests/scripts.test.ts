import { expect, it, vi } from "vitest";
import { ScriptAdapter } from "@openarena/adapters";
import { ArenaError } from "@openarena/protocol";
import { mazeV1 } from "@openarena/challenges";
import {
  compete,
  openSession,
  publishWithRepair,
} from "../apps/cli/src/session.js";

const budget = () => ({
  deadline: Date.now() + 30000,
  signal: new AbortController().signal,
});

it("模拟选手只收公开题面，双方各自一次调用", async () => {
  const session = openSession(":memory:");
  try {
    const a = new ScriptAdapter("down-first"),
      b = new ScriptAdapter("right-first");
    const solve = vi.spyOn(a, "solve");
    await publishWithRepair(a, session.publish, budget());
    expect(
      (await compete(session, "solver-a", a, budget().signal)).result.outcome,
    ).toBe("solved");
    expect(
      (await compete(session, "solver-b", b, budget().signal)).result.outcome,
    ).toBe("wrong");
    expect(solve).toHaveBeenCalledOnce();
    expect(Object.keys(solve.mock.calls[0]![0]).sort()).toEqual([
      "grid",
      "id",
      "maxSteps",
      "rules",
      "type",
    ]);
    const reports = (await session.reports("author")).reports;
    expect(reports.map((r) => [r.player, r.capability])).toEqual([
      ["solver-a.v1", "script"],
      ["solver-b.v1", "script"],
    ]);
  } finally {
    await session.close();
  }
});

it("共享原预算，第一次无效后允许一次修复", async () => {
  const session = openSession(":memory:");
  try {
    const adapter = new ScriptAdapter("down-first");
    const generate = vi
      .spyOn(adapter, "generateChallenge")
      .mockResolvedValueOnce(mazeV1.examples.negative);
    const initial = budget();
    await publishWithRepair(adapter, session.publish, initial);
    expect(generate).toHaveBeenCalledTimes(2);
    expect(generate.mock.calls[1]).toEqual([
      initial,
      expect.stringContaining("证明"),
    ]);
  } finally {
    await session.close();
  }
});

it("两次验题失败不入池、不记负", async () => {
  const session = openSession(":memory:");
  try {
    const adapter = new ScriptAdapter("down-first");
    const generate = vi
      .spyOn(adapter, "generateChallenge")
      .mockResolvedValue(mazeV1.examples.negative);
    await expect(
      publishWithRepair(adapter, session.publish, budget()),
    ).rejects.toMatchObject({ code: "GENERATION_FAILED" });
    expect(generate).toHaveBeenCalledTimes(2);
    await expect(session.claim("solver-b")).rejects.toMatchObject({
      code: "EMPTY_POOL",
    });
    expect((await session.reports("author")).reports).toEqual([]);
  } finally {
    await session.close();
  }
});

it("探测失败不领取、不换选手，取消和截止均有明确错误", async () => {
  const session = openSession(":memory:");
  try {
    const adapter = new ScriptAdapter("down-first");
    await publishWithRepair(adapter, session.publish, budget());
    vi.spyOn(adapter, "probe").mockRejectedValueOnce(
      new ArenaError("UNAVAILABLE", "选手不可用"),
    );
    await expect(
      compete(session, "solver-b", adapter, budget().signal),
    ).rejects.toMatchObject({ code: "UNAVAILABLE" });
    await expect(
      compete(session, "solver-b", adapter, AbortSignal.abort()),
    ).rejects.toMatchObject({ code: "CANCELLED" });
    await expect(
      adapter.generateChallenge({ ...budget(), deadline: 0 }),
    ).rejects.toMatchObject({ code: "TIMEOUT" });
    const attempt = await session.claim("solver-b");
    await expect(
      adapter.solve(attempt.challenge, {
        ...budget(),
        signal: AbortSignal.abort(),
      }),
    ).rejects.toMatchObject({ code: "CANCELLED" });
  } finally {
    await session.close();
  }
});

it("领取后取消算放弃，不能再抽首轮", async () => {
  const session = openSession(":memory:");
  try {
    const adapter = new ScriptAdapter("right-first");
    const controller = new AbortController();
    await publishWithRepair(adapter, session.publish, budget());
    vi.spyOn(adapter, "solve").mockImplementationOnce(async () => {
      controller.abort();
      return { moves: "R" };
    });
    await expect(
      compete(session, "solver-b", adapter, controller.signal),
    ).rejects.toMatchObject({ code: "CANCELLED" });
    expect((await session.reports("author")).reports[0]).toMatchObject({
      outcome: "abandoned",
      submittedAt: null,
    });
    await expect(session.claim("solver-b")).rejects.toMatchObject({
      code: "EMPTY_POOL",
    });
  } finally {
    await session.close();
  }
});
