import Fastify, { type FastifyRequest } from "fastify";
import { randomUUID } from "node:crypto";
import {
  ArenaError,
  claimSchema,
  cursorSchema,
  emptySchema,
  keySchema,
  sourceSchema,
} from "@openarena/protocol";
import type { Limits } from "@openarena/challenges";
import { Arena } from "./arena.js";
import { SqliteStorage } from "./storage.js";
import type { Room } from "@openarena/protocol/room";
import { RoomAccess } from "./access.js";

export interface RefereeOptions {
  filename: string;
  sessions: ReadonlyMap<string, string>;
  clock?: () => number;
  limits?: Limits;
  labels?: ReadonlyMap<string, string>;
  hosted?: { room: Room; key: string };
}

export function createReferee(options: RefereeOptions) {
  const clock = options.clock ?? Date.now;
  const sessions = new Map(options.sessions);
  const db = new SqliteStorage(options.filename);
  const arena = new Arena(db, options.limits, new Map(options.labels));
  try {
    arena.sweep(clock());
  } catch (error) {
    db.close();
    throw error;
  }
  const access = options.hosted
    ? new RoomAccess(db, options.hosted.room)
    : undefined;
  const app = Fastify({
    logger: false,
    bodyLimit: 4096,
    requestTimeout: 10000,
    ...(options.hosted
      ? {
          https: {
            key: options.hosted.key,
            cert: options.hosted.room.cert,
            minVersion: "TLSv1.2" as const,
          },
        }
      : {}),
  });
  app.addHook("onClose", async () => db.close());
  if (access) {
    const timer = setInterval(() => arena.sweep(clock()), 1000);
    timer.unref();
    app.addHook("onClose", async () => clearInterval(timer));
    app.post("/v1/join", async (req) => access.exchange(req.body, clock()));
    app.get("/v1/me", async (req) => ({
      roomId: access.room.id,
      seat: access.authenticate(req.headers.authorization!.slice(7))!.seat,
    }));
  }
  const users = new WeakMap<FastifyRequest, string>();
  app.addHook("onRequest", async (request, reply) => {
    if (access) {
      reply.header("Cache-Control", "no-store");
      if (request.headers.origin)
        throw new ArenaError("ORIGIN", "请通过本机后台连接房间", 403);
      if (request.routeOptions.url === "/v1/join") return;
    }
    const auth = request.headers.authorization;
    const user =
      auth?.startsWith("Bearer ") &&
      (access
        ? access.authenticate(auth.slice(7))?.user_id
        : sessions.get(auth.slice(7)));
    if (!user) throw new ArenaError("UNAUTHORIZED", "需要有效会话", 401);
    users.set(request, user);
  });
  function keyFor(req: FastifyRequest) {
    const raw = req.headers["idempotency-key"];
    if (!access && raw === undefined) return undefined;
    const key = keySchema.safeParse(raw);
    if (!key.success) throw new ArenaError("BAD_KEY", "需要有效幂等键");
    return key.data;
  }
  app.setErrorHandler((error, _, reply) => {
    if (error instanceof ArenaError)
      return reply
        .code(error.status)
        .send({ code: error.code, message: error.message });
    const status =
      error instanceof Error && "statusCode" in error ? error.statusCode : 500;
    if (status === 413)
      return reply
        .code(413)
        .send({ code: "TOO_LARGE", message: "提交内容超过 4096 字节" });
    if (typeof status === "number" && status >= 400 && status < 500) {
      return reply
        .code(status)
        .send({ code: "BAD_REQUEST", message: "请检查请求格式" });
    }
    return reply.code(500).send({
      code: "REFEREE_ERROR",
      message: "裁判服务异常，请查询战报确认状态",
    });
  });
  app.post("/v1/challenges", async (req, reply) => {
    const capability = sourceSchema.shape.capability.safeParse(
      req.headers["x-arena-capability"] ?? "script",
    );
    if (!capability.success) throw new ArenaError("BAD_SOURCE", "选手类型无效");
    const result = arena.publish(
      users.get(req)!,
      req.body,
      clock(),
      capability.data,
      keyFor(req),
    );
    return reply.code(201).send(result);
  });
  app.post("/v1/attempts", async (req, reply) => {
    const claim = claimSchema.safeParse(req.body ?? {});
    if (!claim.success) throw new ArenaError("BAD_CLAIM", "领取参数无效");
    if (
      access &&
      claim.data.source &&
      (!/^(script|http)\.v[1-9]\d{0,8}$/.test(claim.data.source.label) ||
        !claim.data.source.label.startsWith(claim.data.source.capability + "."))
    )
      throw new ArenaError("BAD_SOURCE", "房间只接受公开的能力与配置版本");
    const now = clock();
    arena.sweep(now);
    if (access) reply.header("x-arena-time", String(now));
    return reply
      .code(201)
      .send(
        arena.claim(
          users.get(req)!,
          now,
          claim.data.practiceOf,
          claim.data.source,
          keyFor(req),
        ),
      );
  });
  app.post<{ Params: { id: string } }>(
    "/v1/attempts/:id/answer",
    async (req) => {
      // Arrival means a complete body, before judging. No client-supplied time.
      const received = clock();
      const key = keyFor(req) ?? randomUUID();
      try {
        return arena.answer(
          users.get(req)!,
          req.params.id,
          req.body,
          key,
          received,
        );
      } catch (error) {
        if (!(error instanceof ArenaError))
          arena.invalidate(users.get(req)!, req.params.id, received);
        throw error;
      }
    },
  );
  app.post<{ Params: { id: string } }>(
    "/v1/attempts/:id/abandon",
    async (req) => {
      if (!emptySchema.safeParse(req.body ?? {}).success)
        throw new ArenaError("BAD_REQUEST", "放弃操作无需参数");
      return arena.abandon(users.get(req)!, req.params.id, clock());
    },
  );
  app.get("/v1/match", async (req) => ({
    role: arena.suggestRole(users.get(req)!, clock()),
  }));
  app.get("/v1/reports", async (req) => {
    const cursor = cursorSchema.safeParse(req.query);
    if (!cursor.success)
      throw new ArenaError("BAD_CURSOR", "游标必须是非负整数");
    arena.sweep(clock());
    return arena.reports(users.get(req)!, cursor.data.after ?? 0);
  });
  return app;
}
