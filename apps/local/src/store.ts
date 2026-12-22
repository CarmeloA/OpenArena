import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { ArenaError, type Report, type Answer } from "@openarena/protocol";
import {
  defaultStrategy,
  scripts,
  type Choices,
  type Job,
  type Strategy,
  type Profile,
  type ProfileInput,
  type State,
} from "@openarena/strategy";

export class LocalStore {
  private db: DatabaseSync;
  readonly updates = new EventEmitter();
  constructor(
    file: string,
    readonly identity: string,
  ) {
    this.db = new DatabaseSync(file);
    this.db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;");
    const version = this.db.prepare("PRAGMA user_version").get()!.user_version;
    if (version === 0) {
      this.db.exec("BEGIN IMMEDIATE");
      try {
        this.db.exec(
          readFileSync(
            new URL("../migrations/001_local.sql", import.meta.url),
            "utf8",
          ),
        );
        this.saveStrategy(defaultStrategy());
        this.saveChoices({ default: "follow" });
        this.db.exec("COMMIT");
      } catch (e) {
        this.db.exec("ROLLBACK");
        throw e;
      }
    }
    if (version === 0 || version === 1) {
      this.db.exec(
        "BEGIN IMMEDIATE;" +
          readFileSync(
            new URL("../migrations/002_outbox.sql", import.meta.url),
            "utf8",
          ) +
          "COMMIT;",
      );
    } else if (version !== 2) throw new Error("本机存储版本不兼容");
  }
  enqueue(job: Job, answer: Answer) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare("INSERT INTO outbox VALUES(?,?,?,?,?)")
        .run(
          job.attemptId!,
          job.id,
          randomUUID(),
          job.deadline!,
          JSON.stringify(answer),
        );
      this.save(job, { phase: "queued" });
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  get queued() {
    return this.db
      .prepare("SELECT * FROM outbox ORDER BY deadline")
      .all() as unknown as Array<{
      job: string;
      attempt: string;
      request_key: string;
      deadline: number;
      payload: string;
    }>;
  }
  confirm(attempt: string) {
    const queued = this.queued.find((row) => row.attempt === attempt);
    if (!queued) return;
    const job = this.jobs.find((j) => j.id === queued.job)!;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.prepare("DELETE FROM outbox WHERE attempt=?").run(attempt);
      this.save(job, { phase: "settled" });
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  close() {
    this.db.close();
  }
  get profiles(): Profile[] {
    return [
      ...scripts,
      ...this.db
        .prepare(
          "SELECT data FROM profiles p WHERE version=(SELECT max(version) FROM profiles WHERE id=p.id) ORDER BY rowid",
        )
        .all()
        .map((r) => JSON.parse(String(r.data))),
    ];
  }
  saveProfile(input: ProfileInput, id?: string) {
    const old = this.profiles.find((p) => p.id === id);
    if (id && old?.kind !== "http")
      throw new ArenaError("PROFILE", "选手不存在或不可修改");
    const next: Profile = {
      ...input,
      id: id ?? randomUUID(),
      kind: "http",
      version: (old?.version ?? 0) + 1,
    };
    this.db
      .prepare("INSERT INTO profiles VALUES(?,?,?)")
      .run(next.id, next.version, JSON.stringify(next));
    this.log(next.id, "profile");
    return next;
  }
  get choices(): Choices {
    return JSON.parse(
      String(this.db.prepare("SELECT data FROM preferences").get()!.data),
    );
  }
  saveChoices(choices: Choices) {
    const available = new Set(["follow", ...this.profiles.map((p) => p.id)]);
    for (const id of Object.values(choices))
      if (id && !available.has(id))
        throw new ArenaError("PROFILE", "所选配置不可用");
    this.db
      .prepare("INSERT OR REPLACE INTO preferences VALUES(1,?)")
      .run(JSON.stringify(choices));
    this.log("settings", "choices");
  }
  get strategy(): { strategy: Strategy; version: number } {
    const row = this.db
      .prepare("SELECT * FROM strategy_versions ORDER BY version DESC LIMIT 1")
      .get()!;
    return {
      version: Number(row.version),
      strategy: JSON.parse(String(row.data)),
    };
  }
  saveStrategy(value: Strategy) {
    this.db
      .prepare("INSERT INTO strategy_versions(data) VALUES(?)")
      .run(JSON.stringify(value));
    this.log("settings", "strategy");
  }
  get jobs(): Job[] {
    return this.db
      .prepare("SELECT data FROM jobs ORDER BY started DESC,rowid DESC")
      .all()
      .map((r) => JSON.parse(String(r.data)));
  }
  save(job: Job, change: Partial<Job>, event?: string) {
    Object.assign(job, change, { updated: Date.now() });
    this.db
      .prepare(
        "INSERT INTO jobs VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
      )
      .run(job.id, job.started, JSON.stringify(job));
    this.log(job.id, event ?? job.phase);
  }
  get lastReport(): number {
    return Number(
      this.db.prepare("SELECT coalesce(max(seq),0) AS seq FROM reports").get()!
        .seq,
    );
  }
  addReport(r: Report) {
    const saved = this.db
      .prepare("INSERT OR IGNORE INTO reports VALUES(?,?)")
      .run(r.seq, JSON.stringify(r));
    if (saved.changes) this.log(r.attemptId, "report");
  }
  read(seq: number) {
    if (!this.db.prepare("SELECT 1 FROM reports WHERE seq=?").get(seq))
      throw new ArenaError("NOT_FOUND", "无此战报", 404);
    if (
      this.db
        .prepare("INSERT OR IGNORE INTO report_reads VALUES(?,?)")
        .run(seq, Date.now()).changes
    )
      this.log(String(seq), "opened");
  }
  get reports(): State["reports"] {
    return this.db
      .prepare(
        "SELECT data,opened FROM reports LEFT JOIN report_reads USING(seq) ORDER BY seq DESC",
      )
      .all()
      .map((r) => ({ ...JSON.parse(String(r.data)), read: r.opened !== null }));
  }
  log(subject: string, kind: string) {
    const seq = Number(
      this.db
        .prepare("INSERT INTO activity(subject,kind,at) VALUES (?,?,?)")
        .run(subject, kind, Date.now()).lastInsertRowid,
    );
    this.updates.emit("change", { seq, kind });
  }
  since(seq: number) {
    return this.db
      .prepare("SELECT seq,kind FROM activity WHERE seq>? ORDER BY seq")
      .all(seq);
  }
  state(busy: boolean): State {
    return {
      identity: this.identity,
      profiles: this.profiles,
      choices: this.choices,
      ...this.strategy,
      jobs: this.jobs,
      reports: this.reports,
      busy,
      cursor: Number(
        this.db.prepare("SELECT max(seq) AS seq FROM activity").get()!.seq,
      ),
    };
  }
}
