import { createHash, randomUUID } from "node:crypto";
import {
  ArenaError,
  type Attempt,
  type Report,
  type ReportPage,
  type Result,
  type Source,
} from "@openarena/protocol";
import { rulesFor, type Limits } from "@openarena/challenges";
import type { Storage } from "./storage.js";

const availablePuzzle = `SELECT id,type,public_json FROM challenges c
            WHERE status='published' AND expires_at>? AND author<>?
            AND NOT EXISTS(SELECT 1 FROM attempts a
              WHERE a.challenge_id=c.id AND a.solver=? AND a.mode='first')
            ORDER BY random() LIMIT 1`;
const DAY = 86_400_000;
const LEASE = 45_000;
type Lease = {
  id: string;
  challenge_id: string;
  solver: string;
  deadline: number;
  result_json: string | null;
  answer_json: string | null;
};
type Published = { id: string; type: string; public_json: string };
type ReportRow = Lease & {
  author: string;
  seq: number;
  type: Report["type"];
  mode: Report["mode"];
  profile: string;
  capability: Report["capability"];
  author_capability: Report["authorCapability"];
  claimed_at: number;
  submitted_at: number | null;
  settled_at: number;
  result_json: string;
};

export class Arena {
  constructor(
    private readonly db: Storage,
    private readonly limits?: Limits,
    private readonly labels: ReadonlyMap<string, string> = new Map(),
  ) {}

  // Receipt and mutation share a write transaction. Replays return the original
  // lease (including its original deadline), never a second random draw.
  private once<T>(
    actor: string,
    operation: string,
    key: string | undefined,
    body: unknown,
    work: () => T,
  ): T {
    return this.db.transaction(() => {
      if (!key) return work();
      const digest = createHash("sha256")
        .update(JSON.stringify(body))
        .digest("hex");
      const prior = this.db.get<{ digest: string; response: string }>(
        "SELECT digest,response FROM receipts WHERE actor=? AND operation=? AND request_key=?",
        actor,
        operation,
        key,
      );
      if (prior) {
        if (prior.digest !== digest)
          throw new ArenaError("KEY_CONFLICT", "同一请求编号不能变更内容", 409);
        return JSON.parse(prior.response) as T;
      }
      const result = work();
      this.db.run(
        "INSERT INTO receipts VALUES(?,?,?,?,?)",
        actor,
        operation,
        key,
        digest,
        JSON.stringify(result),
      );
      return result;
    });
  }

  private event(
    challenge: string,
    attempt: string | null,
    kind: string,
    now: number,
    step: number | null = null,
  ) {
    this.db.run(
      "INSERT INTO events(challenge_id,attempt_id,kind,at,step) VALUES (?,?,?,?,?)",
      challenge,
      attempt,
      kind,
      now,
      step,
    );
  }

  publish(
    author: string,
    data: unknown,
    now: number,
    capability: Source["capability"] = "script",
    key?: string,
  ) {
    const type =
      data && typeof data === "object" && "type" in data
        ? data.type
        : undefined;
    const rules = rulesFor(type);
    const { submission } = rules.validate(data, this.limits);
    const canonical = rules.canonical(submission);
    return this.once(author, "publish", key, [submission, capability], () => {
      if (
        this.db.get("SELECT 1 FROM challenges WHERE canonical=?", canonical)
      ) {
        throw new ArenaError("DUPLICATE", "该题已发布", 409);
      }
      const id = randomUUID();
      this.db.run("INSERT OR IGNORE INTO users VALUES (?)", author);
      this.db.run(
        `INSERT INTO challenges
        (id,author,type,version,canonical,public_json,proof_json,status,created_at,expires_at,author_capability)
        VALUES (?,?,?,?,?,?,?,'published',?,?,?)`,
        id,
        author,
        rules.type,
        rules.version,
        canonical,
        JSON.stringify(rules.project(id, submission)),
        JSON.stringify(rules.proof(submission)),
        now,
        now + DAY,
        capability,
      );
      this.event(id, null, "published", now);
      return { id };
    });
  }

  suggestRole(user: string, now: number) {
    return this.db.get(availablePuzzle, now, user, user) ? "solver" : "author";
  }
  claim(
    solver: string,
    now: number,
    practiceOf?: string,
    source?: Source,
    key?: string,
  ): Attempt {
    return this.once(solver, "claim", key, [practiceOf, source], () => {
      // A retry always refers to this solver's completed first attempt.
      const puzzle = practiceOf
        ? this.db.get<Published>(
            `SELECT c.id,c.type,c.public_json FROM challenges c
            JOIN attempts a ON c.id=a.challenge_id
            WHERE a.id=? AND a.solver=? AND a.mode='first' AND a.settled_at IS NOT NULL
            AND c.status='published' AND c.expires_at>?`,
            practiceOf,
            solver,
            now,
          )
        : this.db.get<Published>(availablePuzzle, now, solver, solver);
      if (!puzzle)
        throw practiceOf
          ? new ArenaError("NOT_FOUND", "没有可用的首轮记录", 404)
          : new ArenaError(
              "EMPTY_POOL",
              "没有可领取的新题，可先出题或使用已完成的题目练习",
              404,
            );
      const attemptId = randomUUID(),
        deadline = now + LEASE;
      this.db.run("INSERT OR IGNORE INTO users VALUES (?)", solver);
      this.db.run(
        `INSERT INTO attempts
        (id,challenge_id,solver,mode,profile,capability,claimed_at,deadline)
        VALUES (?,?,?,?,?,?,?,?)`,
        attemptId,
        puzzle.id,
        solver,
        practiceOf ? "practice" : "first",
        source?.label ?? this.labels.get(solver) ?? "script.v1",
        source?.capability ?? "script",
        now,
        deadline,
      );
      this.event(puzzle.id, attemptId, "claimed", now);
      return {
        attemptId,
        deadline,
        challenge: rulesFor(puzzle.type).publicSchema.parse(
          JSON.parse(puzzle.public_json),
        ),
      };
    });
  }

  // Called only while holding the write transaction. The result and the event
  // become visible together, even when a process stops during settlement.
  private finish(row: Lease, result: Result, now: number) {
    this.db.run(
      "UPDATE attempts SET settled_at=?,result_json=? WHERE id=? AND settled_at IS NULL",
      now,
      JSON.stringify(result),
      row.id,
    );
    this.event(row.challenge_id, row.id, "settled", now);
    return result;
  }

  private owned(solver: string, id: string) {
    const row = this.db.get<Lease>(
      "SELECT * FROM attempts WHERE id=? AND solver=?",
      id,
      solver,
    );
    if (!row) throw new ArenaError("NOT_FOUND", "没有该挑战记录", 404);
    return row;
  }

  answer(
    solver: string,
    id: string,
    input: unknown,
    key: string,
    received: number,
  ): Result {
    return this.db.transaction(() => {
      const row = this.owned(solver, id);
      const puzzle = this.db.get<Published>(
        "SELECT id,type,public_json FROM challenges WHERE id=?",
        row.challenge_id,
      )!;
      const rules = rulesFor(puzzle.type);
      const parsed = rules.answerSchema.safeParse(input);
      if (!parsed.success)
        throw new ArenaError(
          "BAD_ANSWER",
          "答案字段、长度或字符不符合题型协议",
        );
      const encoded = JSON.stringify(parsed.data);
      if (row.result_json) {
        if (row.answer_json && row.answer_json !== encoded) {
          throw new ArenaError(
            "ANSWER_CONFLICT",
            "本次挑战已提交其他答案",
            409,
          );
        }
        return JSON.parse(row.result_json) as Result;
      }
      if (received >= row.deadline)
        return this.finish(row, { outcome: "timeout" }, row.deadline);
      const view = rules.publicSchema.parse(JSON.parse(puzzle.public_json));
      const verdict = rules.judge(view, parsed.data);
      this.db.run(
        "UPDATE attempts SET submitted_at=?,answer_json=?,answer_key=? WHERE id=?",
        received,
        encoded,
        key,
        id,
      );
      this.event(row.challenge_id, id, "submitted", received);
      for (const event of rules.events(verdict))
        this.event(row.challenge_id, id, event.kind, received, event.step);
      return this.finish(row, verdict, received);
    });
  }

  abandon(solver: string, id: string, now: number) {
    return this.db.transaction(() => {
      const row = this.owned(solver, id);
      if (row.result_json) return JSON.parse(row.result_json) as Result;
      return now >= row.deadline
        ? this.finish(row, { outcome: "timeout" }, row.deadline)
        : this.finish(row, { outcome: "abandoned" }, now);
    });
  }

  // Trusted referee operation only. A contestant cannot erase their own loss.
  invalidate(solver: string, id: string, now: number) {
    this.db.transaction(() => {
      const row = this.db.get<Lease>(
        "SELECT * FROM attempts WHERE id=? AND solver=? AND settled_at IS NULL",
        id,
        solver,
      );
      if (row) this.finish(row, { outcome: "invalid" }, now);
    });
  }

  sweep(now: number) {
    this.db.transaction(() => {
      this.db.run(
        "UPDATE challenges SET status='expired' WHERE status='published' AND expires_at<=?",
        now,
      );
      for (const row of this.db.all<Lease>(
        "SELECT * FROM attempts WHERE settled_at IS NULL AND deadline<=? ORDER BY deadline,id",
        now,
      )) {
        this.finish(row, { outcome: "timeout" }, row.deadline);
      }
    });
  }

  reports(user: string, after: number): ReportPage {
    const rows = this.db.all<ReportRow>(
      `SELECT e.seq,c.type,c.author,c.author_capability,a.*
      FROM events e JOIN attempts a ON e.attempt_id=a.id JOIN challenges c ON c.id=a.challenge_id
      WHERE e.kind='settled' AND e.seq>? AND (c.author=? OR a.solver=?)
      ORDER BY e.seq LIMIT 100`,
      after,
      user,
      user,
    );
    const reports = rows.map((row): Report => {
      const own = row.solver === user;
      const result = JSON.parse(row.result_json) as Result;
      const report: Report = {
        seq: row.seq,
        role: own ? "solver" : "author",
        attemptId: row.id,
        challengeId: row.challenge_id,
        mode: row.mode,
        type: row.type,
        player: row.profile,
        capability: row.capability,
        authorCapability: row.author_capability,
        claimedAt: row.claimed_at,
        deadline: row.deadline,
        submittedAt: row.submitted_at,
        settledAt: row.settled_at,
        outcome: result.outcome,
      };
      if (row.answer_json)
        report.firstMove = rulesFor(row.type).firstMove(
          JSON.parse(row.answer_json),
        );
      if ("replay" in result) {
        if (own) report.replay = result.replay;
        if (result.failure) report.failure = result.failure;
        if (result.key) report.key = result.key;
      }
      return report;
    });
    return { reports, nextCursor: reports.at(-1)?.seq ?? after };
  }
}
