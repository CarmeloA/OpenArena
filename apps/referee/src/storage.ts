import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

type Value = string | number | null;

export interface Storage {
  transaction<T>(work: () => T): T;
  run(sql: string, ...args: Value[]): void;
  get<T>(sql: string, ...args: Value[]): T | undefined;
  all<T>(sql: string, ...args: Value[]): T[];
  close(): void;
}

export class SqliteStorage implements Storage {
  private readonly db: DatabaseSync;

  constructor(filename: string) {
    this.db = new DatabaseSync(filename);
    try {
      this.db.exec(
        "PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;",
      );
      this.transaction(() => {
        const version = this.db.prepare("PRAGMA user_version").get()!
          .user_version;
        if (version === 0) {
          this.db.exec(
            readFileSync(
              new URL("../migrations/001_initial.sql", import.meta.url),
              "utf8",
            ),
          );
        }
        if (version === 0 || version === 1) {
          this.db.exec(
            readFileSync(
              new URL("../migrations/002_sources.sql", import.meta.url),
              "utf8",
            ),
          );
        }
        if (version === 0 || version === 1 || version === 2) {
          this.db.exec(
            readFileSync(
              new URL("../migrations/003_room.sql", import.meta.url),
              "utf8",
            ),
          );
        } else if (version !== 3) {
          throw new Error("数据库版本不支持，请检查裁判版本");
        }
      });
    } catch (error) {
      this.close();
      throw error;
    }
  }

  transaction<T>(work: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  run(sql: string, ...args: Value[]) {
    this.db.prepare(sql).run(...args);
  }
  get<T>(sql: string, ...args: Value[]) {
    return this.db.prepare(sql).get(...args) as T | undefined;
  }
  all<T>(sql: string, ...args: Value[]) {
    return this.db.prepare(sql).all(...args) as T[];
  }
  close() {
    this.db.close();
  }
}
