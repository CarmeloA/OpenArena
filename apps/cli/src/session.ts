import { randomUUID } from "node:crypto";
import { checkBudget, type Adapter, type Budget } from "@openarena/adapters";
import type { Submission } from "@openarena/protocol/author";
import {
  ArenaError,
  type Attempt,
  type ReportPage,
  type Result,
} from "@openarena/protocol";
import { createReferee } from "@openarena/referee";

export const actors = ["author", "solver-a", "solver-b"] as const;
export type Actor = (typeof actors)[number];

export function openSession(filename: string) {
  const tokens = new Map(actors.map((actor) => [actor, randomUUID()]));
  const app = createReferee({
    filename,
    sessions: new Map([...tokens].map(([user, token]) => [token, user])),
    labels: new Map([
      ["solver-a", "solver-a.v1"],
      ["solver-b", "solver-b.v1"],
    ]),
  });

  // Exercise the actual HTTP handlers in-process without binding a port.
  async function request<T>(
    actor: Actor,
    url: string,
    payload?: object,
  ): Promise<T> {
    const response = await app.inject({
      method: payload ? "POST" : "GET",
      url,
      headers: {
        authorization: "Bearer " + tokens.get(actor),
        "idempotency-key": randomUUID(),
      },
      ...(payload ? { payload } : {}),
    });
    if (response.statusCode >= 400) {
      const { code, message } = response.json();
      throw new ArenaError(code, message, response.statusCode);
    }
    return response.json<T>();
  }

  return {
    close: () => app.close(),
    publish: (data: Submission) =>
      request<{ id: string }>("author", "/v1/challenges", data),
    claim: (actor: Actor) => request<Attempt>(actor, "/v1/attempts", {}),
    submit: (actor: Actor, id: string, answer: object) =>
      request<Result>(actor, "/v1/attempts/" + id + "/answer", answer),
    abandon: (actor: Actor, id: string) =>
      request<Result>(actor, "/v1/attempts/" + id + "/abandon", {}),
    reports: (actor: Actor, after = 0) =>
      request<ReportPage>(actor, "/v1/reports?after=" + after),
  };
}
type Session = ReturnType<typeof openSession>;

export async function publishWithRepair(
  adapter: Adapter,
  publish: Session["publish"],
  budget: Budget,
) {
  await adapter.probe(budget);
  let correction: string | undefined;
  for (let attempt = 1; attempt <= 2; attempt++) {
    checkBudget(budget);
    const data = await adapter.generateChallenge(budget, correction);
    checkBudget(budget);
    try {
      return await publish(data);
    } catch (error) {
      if (
        !(error instanceof ArenaError) ||
        (error.status !== 400 && error.code !== "DUPLICATE")
      )
        throw error;
      correction = error.message;
    }
  }
  throw new ArenaError(
    "GENERATION_FAILED",
    "两次验题均失败，未发布，也未记负。" + correction,
  );
}

export async function compete(
  session: Session,
  actor: Actor,
  adapter: Adapter,
  signal: AbortSignal,
) {
  const probeBudget = { deadline: Date.now() + 45000, signal };
  await adapter.probe(probeBudget);
  checkBudget(probeBudget);
  const attempt = await session.claim(actor);
  try {
    const answer = await adapter.solve(attempt.challenge, {
      deadline: attempt.deadline,
      signal,
    });
    if (signal.aborted) throw new ArenaError("CANCELLED", "已取消脚本任务");
    const result = await session.submit(actor, attempt.attemptId, answer);
    return { attempt, result };
  } catch (error) {
    if (error instanceof ArenaError && error.code === "CANCELLED") {
      await session.abandon(actor, attempt.attemptId);
    }
    throw error;
  }
}
