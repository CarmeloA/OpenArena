import { randomUUID } from "node:crypto";
import {
  ArenaError,
  publicMazeSchema,
  type Attempt,
} from "@openarena/protocol";
import {
  ChatAdapter,
  OfflinePlayer,
  checkBudget,
  type Budget,
  type Adapter,
} from "@openarena/adapters";
import {
  choose,
  merge,
  instructionText,
  checkMap,
  checkRoute,
  type Job,
  type Start,
  type Snapshot,
} from "@openarena/strategy";
import type { Gateway } from "./gateway.js";
import type { LocalStore } from "./store.js";

type Active = {
  store: LocalStore;
  job: Job;
  controller: AbortController;
  resume?: (text: string) => void;
};
export function makeAdapter(snapshot: Snapshot, seed: number): Adapter {
  const { profile, guide } = snapshot;
  if (profile.kind === "http")
    return new ChatAdapter({
      ...profile,
      instructions: instructionText(guide),
    });
  return new OfflinePlayer(
    profile.model === "right-first" ? "right-first" : "down-first",
    { ...guide.hard, seed, text: guide.layers.map((l) => l.text).join("\n") },
  );
}
export class Runner {
  private active: Active | undefined;
  private pending: Promise<void> | undefined;
  constructor(
    private gateway: Gateway,
    private stores: LocalStore[],
    private factory = makeAdapter,
  ) {}
  get busy() {
    return Boolean(this.active);
  }
  async recover() {
    await this.gateway.sync();
    for (const store of this.stores)
      for (const job of store.jobs) {
        if (
          ["settled", "cancelled", "failed", "published", "queued"].includes(
            job.phase,
          )
        )
          continue;
        if (
          job.attemptId &&
          store.reports.some((r) => r.attemptId === job.attemptId)
        ) {
          store.save(job, { phase: "settled" });
        } else
          store.save(job, {
            phase: "failed",
            code: "INTERRUPTED",
            error: "后台已重启，未重复调用选手。未交卷的首轮将在截止时结算。",
          });
      }
  }
  start(store: LocalStore, input: Start) {
    if (this.active)
      throw new ArenaError("BUSY", "本机已有任务，请等待完成后再试", 409);
    if (!this.gateway.online)
      throw new ArenaError("OFFLINE", "裁判暂未连接，恢复后再发起任务", 503);
    if (store.queued.length)
      throw new ArenaError("PENDING", "上一份交卷还在等待裁判确认", 409);
    const { role, note, practiceOf, manual } = input;
    if (
      practiceOf &&
      (role !== "solver" ||
        !store.reports.some(
          (r) =>
            r.attemptId === practiceOf &&
            r.role === "solver" &&
            r.mode === "first",
        ))
    )
      throw new ArenaError("PRACTICE", "请选择本人已完成的首轮战报");
    const profile = choose(
      store.profiles,
      store.choices,
      role,
      input.profileId,
    );
    if (profile.kind === "http" && !input.consent)
      throw new ArenaError(
        "CONSENT",
        "请确认发送题面与本人指导，供应商可能收费",
      );
    if (profile.kind === "http" && input.profileVersion !== profile.version)
      throw new ArenaError(
        "STALE_PROFILE",
        "配置已更改，请核对模型和供应商后重新确认",
      );
    const { strategy, version } = store.strategy;
    const guide = merge(role, strategy, version, note);
    const snapshot: Snapshot = {
      role,
      profile,
      strategyVersion: version,
      guide,
      manual,
      ...(practiceOf ? { practiceOf } : {}),
    };
    const job: Job = {
      id: randomUUID(),
      phase: "probing",
      started: Date.now(),
      updated: Date.now(),
      snapshot,
    };
    this.active = { job, store, controller: new AbortController() };
    const old = store.jobs.find((j) => j.attemptId === practiceOf);
    store.save(
      job,
      {},
      practiceOf
        ? old?.snapshot.profile.id !== profile.id
          ? "switch_retry"
          : "guide_retry"
        : "start",
    );
    for (const s of this.stores) if (s !== store) s.log("local", "busy");
    this.pending = this.run(this.active);
    return { id: job.id };
  }
  control(store: LocalStore, id: string, text?: string) {
    const a = this.active;
    if (!a || a.store !== store || a.job.id !== id)
      throw new ArenaError("NOT_ACTIVE", "任务不存在或已结束", 404);
    if (text === undefined) {
      if (["submitted", "settled", "published", "queued"].includes(a.job.phase))
        throw new ArenaError("ENDED", "已提交，不能取消");
      a.controller.abort();
    } else if (a.resume) a.resume(text);
    else throw new ArenaError("STARTED", "选手已开始，新增指导只可用于练习");
  }
  async stop() {
    this.active?.controller.abort();
    await this.pending;
  }
  private async run(a: Active) {
    const { store, job, controller } = a;
    const { snapshot } = job;
    const signal = controller.signal;
    try {
      const seed = this.stores.reduce(
        (n, s) => n + s.jobs.filter((j) => j.phase === "published").length,
        0,
      );
      const adapter = this.factory(snapshot, seed);
      const author = snapshot.role === "author";
      const deadline = job.started + (author ? 30000 : 10000);
      await adapter.probe({
        deadline: Math.min(
          deadline,
          job.started + snapshot.profile.timeout * 1000,
        ),
        signal,
      });
      checkBudget({ deadline, signal });
      if (author) await this.publish(a, seed, { deadline, signal });
      else await this.solve(a, seed);
    } catch (error) {
      if (job.attemptId && job.phase !== "submitted" && job.phase !== "queued")
        await this.gateway.abandon(store, job.attemptId).catch(() => undefined);
      const e =
        error instanceof ArenaError
          ? error
          : new ArenaError("SERVICE", "本机服务异常，请检查战报");
      store.save(job, {
        phase: e.code === "CANCELLED" ? "cancelled" : "failed",
        error: e.message,
        code: e.code,
      });
    } finally {
      try {
        await this.gateway.sync();
      } catch {
        // Keep the referee result authoritative. The next idle sweep retries sync.
        store.save(job, {
          code: "SYNC",
          error: "战报同步暂时失败，后台将自动重试",
        });
      } finally {
        this.active = undefined;
        for (const s of this.stores) s.log("local", "idle");
      }
    }
  }
  private async publish({ store, job }: Active, seed: number, budget: Budget) {
    const { snapshot } = job;
    let correction: string | undefined;
    for (let i = 0; i < snapshot.profile.calls; i++) {
      checkBudget(budget);
      store.save(job, { phase: "generating", deadline: budget.deadline });
      try {
        const data = await this.factory(snapshot, seed + i).generateChallenge(
          {
            ...budget,
            deadline: Math.min(
              budget.deadline,
              Date.now() + snapshot.profile.timeout * 1000,
            ),
          },
          correction,
        );
        checkBudget(budget);
        store.save(job, { phase: "validating" });
        checkMap(data.grid, snapshot.guide);
        const { id } = await this.gateway.publish(
          store,
          data,
          snapshot.profile,
        );
        const challenge = publicMazeSchema.parse({
          id,
          type: data.type,
          grid: data.grid,
          maxSteps: data.maxSteps,
          rules: "UDLR 每次一格，首次到达终点即结束",
        });
        store.save(job, { phase: "published", challenge });
        return;
      } catch (e) {
        if (
          !(e instanceof ArenaError) ||
          ![
            "FORMAT",
            "CONSTRAINT",
            "BAD_PUZZLE",
            "DUPLICATE",
            "BAD_PROOF",
            "DIFFICULTY",
            "RAGGED",
            "ENDPOINTS",
            "UNREACHABLE",
          ].includes(e.code)
        )
          throw e;
        correction = e.message;
        if (i + 1 === snapshot.profile.calls)
          throw new ArenaError(
            e.code,
            `出题失败（已尝试 ${i + 1} 次）。${correction}`,
          );
      }
    }
  }
  private waitForNote(a: Active, { deadline }: Attempt) {
    const signal = a.controller.signal;
    return new Promise<string>((resolve, reject) => {
      const done = (text?: string) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
        delete a.resume;
        if (text === undefined)
          reject(
            signal.aborted
              ? new ArenaError("CANCELLED", "已取消挑战")
              : new ArenaError("TIMEOUT", "补充指导已超时"),
          );
        else resolve(text);
      };
      const cancel = () => done();
      const timer = setTimeout(cancel, Math.max(0, deadline - Date.now()));
      signal.addEventListener("abort", cancel, { once: true });
      a.resume = done;
    });
  }
  private async solve(a: Active, seed: number) {
    const { store, job } = a;
    const { snapshot } = job;
    const signal = a.controller.signal;
    const attempt = await this.gateway.claim(
      store,
      snapshot.profile,
      snapshot.practiceOf,
    );
    const { challenge, deadline, attemptId } = attempt;
    store.save(job, { phase: "claimed", challenge, deadline, attemptId });
    checkBudget({ signal, deadline });
    if (snapshot.manual) {
      store.save(job, { phase: "waiting" });
      const text = await this.waitForNote(a, attempt);
      if (text)
        snapshot.guide.layers.push({
          source: "supplement",
          version: 1,
          text,
          level: "prefer",
          hard: {},
        });
    }
    checkBudget({ signal, deadline });
    store.save(job, { phase: "solving" });
    const adapter = this.factory(snapshot, seed);
    const answer = await adapter.solve(challenge, {
      signal,
      deadline: Math.min(
        deadline,
        Date.now() + snapshot.profile.timeout * 1000,
      ),
    });
    checkBudget({ signal, deadline });
    checkRoute(challenge, answer.moves, snapshot.guide);
    const response = await this.gateway.submit(store, job, answer);
    if (!response) return;
    if (response.outcome === "solved" || response.outcome === "wrong")
      store.save(job, { phase: "submitted" });
    store.save(job, { phase: "settled" });
  }
}
