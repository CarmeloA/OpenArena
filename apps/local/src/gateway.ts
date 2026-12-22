import { randomUUID } from "node:crypto";
import { createReferee } from "@openarena/referee";
import {
  ArenaError,
  type Answer,
  type Attempt,
  type Result,
  type ReportPage,
} from "@openarena/protocol";
import {
  parseAttempt,
  parseResult,
  parseReports,
  publishReply,
} from "@openarena/protocol/room";
import type { Submission } from "@openarena/protocol/author";
import { roleSchema, type Profile, type Job } from "@openarena/strategy";
import type { LocalStore } from "./store.js";
import type { Remote } from "./remote.js";

export class Gateway {
  private readonly tokens = new Map<string, string>();
  private readonly referee?: ReturnType<typeof createReferee>;
  private syncing: Promise<void> | undefined;
  private issue = "";
  get online() {
    return !this.issue;
  }
  constructor(
    filename: string,
    private stores: LocalStore[],
    private remote?: Remote,
  ) {
    if (remote) {
      if (stores.length !== 1 || stores[0]?.identity !== remote.connection.seat)
        throw Error("本机服务只能使用已加入的单一房间身份");
      return;
    }
    for (const s of stores) this.tokens.set(s.identity, randomUUID());
    this.referee = createReferee({
      filename,
      sessions: new Map([...this.tokens].map(([user, t]) => [t, user])),
    });
  }
  async close() {
    await this.syncing?.catch(() => {});
    await this.referee?.close();
  }
  status(s: LocalStore) {
    if (!this.remote) return {};
    const { id, name } = this.remote.connection.room;
    return {
      room: {
        name,
        id,
        online: this.online,
        queued: s.queued.length,
        cursor: s.lastReport,
        issue: this.issue,
      },
    };
  }
  private connection(issue: string) {
    if (this.remote && this.issue !== issue) {
      this.issue = issue;
      for (const s of this.stores) s.log("room", issue ? "offline" : "online");
    }
  }
  private async send(
    s: LocalStore,
    path: string,
    payload?: object,
    headers: Record<string, string> = {},
  ) {
    if (this.remote) {
      // Retry only delivery. Never retry generation, and keep the original key.
      for (let n = 0; ; n++) {
        try {
          return await this.remote.call(path, payload, headers);
        } catch (e) {
          if (
            !(e instanceof ArenaError) ||
            e.code !== "OFFLINE" ||
            n >= 1 ||
            !["/v1/challenges", "/v1/attempts"].includes(path)
          )
            throw e;
        }
      }
    }
    const res = await this.referee!.inject({
      method: payload ? "POST" : "GET",
      url: path,
      headers: {
        ...headers,
        authorization: "Bearer " + this.tokens.get(s.identity),
      },
      ...(payload ? { payload } : {}),
    });
    if (res.statusCode >= 400) {
      const { code, message } = res.json();
      throw new ArenaError(code, message, res.statusCode);
    }
    return { data: res.json<unknown>(), offset: 0 };
  }
  async publish(s: LocalStore, data: Submission, p: Profile) {
    const reply = await this.send(s, "/v1/challenges", data, {
      "x-arena-capability": p.kind,
      "idempotency-key": randomUUID(),
    });
    return publishReply.parse(reply.data);
  }
  async match(s: LocalStore) {
    const { data } = await this.send(s, "/v1/match");
    return { role: roleSchema.parse((data as { role: unknown }).role) };
  }
  async claim(
    s: LocalStore,
    p: Profile,
    practiceOf?: string,
  ): Promise<Attempt> {
    const label = (this.remote ? p.kind : p.id) + ".v" + p.version;
    const reply = await this.send(
      s,
      "/v1/attempts",
      { practiceOf, source: { capability: p.kind, label } },
      { "idempotency-key": randomUUID() },
    );
    const attempt = parseAttempt(reply.data);
    // Translate the referee's absolute clock to a conservative local deadline.
    if (!Number.isFinite(reply.offset))
      throw new ArenaError("CLOCK", "缺少裁判时钟");
    return { ...attempt, deadline: attempt.deadline + reply.offset };
  }
  private async answer(s: LocalStore, id: string, data: Answer, key: string) {
    const res = await this.send(s, "/v1/attempts/" + id + "/answer", data, {
      "idempotency-key": key,
    });
    return parseResult(res.data);
  }
  async submit(
    s: LocalStore,
    job: Job,
    data: Answer,
  ): Promise<Result | undefined> {
    if (!this.remote)
      return this.answer(s, job.attemptId!, data, job.attemptId!);
    s.enqueue(job, data);
    // sync() runs at job completion, on reconnect and on restart. Only an
    // authoritative report removes the saved answer.
    await this.flush(s).catch(() => {});
    return undefined;
  }
  async abandon(s: LocalStore, id: string) {
    return parseResult(
      (await this.send(s, "/v1/attempts/" + id + "/abandon", {})).data,
    );
  }
  private async flush(s: LocalStore) {
    for (const row of s.queued) {
      if (Date.now() >= row.deadline) continue;
      const result = await this.answer(
        s,
        row.attempt,
        JSON.parse(row.payload),
        row.request_key,
      );
      if (result.outcome === "solved" || result.outcome === "wrong")
        s.log(row.job, "submitted");
    }
  }
  private async pull(store: LocalStore) {
    let page: ReportPage;
    do {
      const after = store.lastReport;
      const raw = (await this.send(store, "/v1/reports?after=" + after)).data;
      // Embedded legacy databases may use IDs that predate the UUID wire schema.
      page = this.remote ? parseReports(raw) : (raw as ReportPage);
      let cursor = after;
      for (const r of page.reports) {
        if (r.seq <= cursor) throw new ArenaError("CURSOR", "裁判游标非递增");
        cursor = r.seq;
      }
      if (cursor !== page.nextCursor)
        throw new ArenaError("CURSOR", "裁判游标与战报不符");
      for (const r of page.reports) store.addReport(r);
    } while (page.reports.length === 100);
    // Covers a crash between persisting a report and acknowledging its outbox row.
    for (const item of store.queued)
      if (store.reports.some((r) => r.attemptId === item.attempt))
        store.confirm(item.attempt);
  }
  sync() {
    if (!this.syncing)
      this.syncing = this.syncAll().finally(() => {
        this.syncing = undefined;
      });
    return this.syncing;
  }
  private async syncAll() {
    try {
      for (const s of this.stores) {
        await this.pull(s);
        if (s.queued.length) {
          await this.flush(s);
          await this.pull(s);
        }
      }
      this.connection("");
    } catch (e) {
      if (!this.remote) throw e;
      this.connection(
        e instanceof ArenaError ? e.message : "裁判响应异常，正在重连",
      );
    }
  }
}
