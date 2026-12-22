import { randomUUID } from "node:crypto";
import { createReferee } from "@openarena/referee";
import {
  ArenaError,
  type Attempt,
  type ReportPage,
  type Answer,
  type Result,
} from "@openarena/protocol";
import type { Submission } from "@openarena/protocol/author";
import type { Profile } from "@openarena/strategy";
import type { LocalStore } from "./store.js";

export class Gateway {
  private readonly tokens = new Map<string, string>();
  private readonly referee: ReturnType<typeof createReferee>;
  constructor(
    filename: string,
    private readonly stores: LocalStore[],
  ) {
    for (const store of stores) this.tokens.set(store.identity, randomUUID());
    this.referee = createReferee({
      filename,
      sessions: new Map([...this.tokens].map(([user, token]) => [token, user])),
    });
  }
  close() {
    return this.referee.close();
  }
  private async send<T>(
    store: LocalStore,
    url: string,
    payload?: object,
    headers: Record<string, string> = {},
  ): Promise<T> {
    const res = await this.referee.inject({
      method: payload ? "POST" : "GET",
      url,
      headers: {
        ...headers,
        authorization: "Bearer " + this.tokens.get(store.identity),
      },
      ...(payload ? { payload } : {}),
    });
    if (res.statusCode >= 400) {
      const { code, message } = res.json();
      throw new ArenaError(code, message, res.statusCode);
    }
    return res.json<T>();
  }
  publish(s: LocalStore, data: Submission, p: Profile) {
    return this.send<{ id: string }>(s, "/v1/challenges", data, {
      "x-arena-capability": p.kind,
    });
  }
  claim(s: LocalStore, p: Profile, practiceOf?: string) {
    return this.send<Attempt>(s, "/v1/attempts", {
      practiceOf,
      source: { capability: p.kind, label: p.id + ".v" + p.version },
    });
  }
  submit(s: LocalStore, id: string, data: Answer) {
    return this.send<Result>(s, "/v1/attempts/" + id + "/answer", data, {
      "idempotency-key": id,
    });
  }
  abandon(s: LocalStore, id: string) {
    return this.send<Result>(s, "/v1/attempts/" + id + "/abandon", {});
  }
  async sync() {
    for (const store of this.stores) {
      let page: ReportPage;
      do {
        page = await this.send<ReportPage>(
          store,
          "/v1/reports?after=" + store.lastReport,
        );
        for (const r of page.reports) store.addReport(r);
      } while (page.reports.length === 100);
    }
  }
}
