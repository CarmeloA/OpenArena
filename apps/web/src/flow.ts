import {
  emptyInstruction,
  type State,
  type Entry,
  type Job,
  type Role,
} from "@openarena/strategy";
export type Retry = { job: Job; r: Entry; change: boolean };
export function plan(role: Role, retry?: Retry) {
  const prior = retry?.job.snapshot;
  const layer =
    prior?.guide.layers.find((l) => l.source === "turn") ?? emptyInstruction();
  return {
    role,
    note: { text: layer.text, hard: layer.hard, level: layer.level },
    practice:
      role === "solver" && retry
        ? (prior?.practiceOf ?? retry.r.attemptId)
        : undefined,
    player: retry?.change ? "follow" : prior?.profile.id,
  };
}
export function liveJob(jobs: State["jobs"]) {
  return jobs.find(
    (j) =>
      !["failed", "cancelled", "published", "settled", "queued"].includes(
        j.phase,
      ),
  );
}
export function resultFor(job: Job, reports: Entry[]) {
  return reports.find((r) =>
    job.snapshot.role === "author"
      ? r.role === "author" &&
        r.mode === "first" &&
        r.challengeId === job.challenge?.id
      : r.role === "solver" && r.attemptId === job.attemptId,
  );
}
export function headline(r: Entry) {
  if (r.role === "author")
    return {
      solved: "对手破解了迷局",
      wrong: "防守成功",
      timeout: "对方超时",
      abandoned: "对方已放弃",
      invalid: "本局无效",
    }[r.outcome];
  return {
    solved: "破解成功",
    wrong: "未能破解",
    timeout: "挑战超时",
    abandoned: "已放弃",
    invalid: "本局无效",
  }[r.outcome];
}
