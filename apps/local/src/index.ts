import Fastify, { type FastifyRequest } from "fastify";
import { join } from "node:path";
import type { ServerResponse } from "node:http";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { z } from "zod";
import { ArenaError, cursorSchema } from "@openarena/protocol";
import {
  choicesSchema,
  profileSchema,
  startSchema,
  strategySchema,
  merge,
  emptyInstruction,
} from "@openarena/strategy";
import { validateEndpoint } from "@openarena/adapters";
import { LocalStore } from "./store.js";
import { Gateway } from "./gateway.js";
import { Runner, type makeAdapter } from "./runner.js";
import type { Remote } from "./remote.js";

export interface Options {
  dir: string;
  origin: string;
  tokens: Partial<Record<"A" | "B", string>>;
  remote?: Remote;
  web?: string;
  factory?: typeof makeAdapter;
}
function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success)
    throw new ArenaError(
      "INVALID",
      "参数格式有误，请检查 " +
        result.error.issues.map((i) => i.path.join(".")).join("、"),
    );
  return result.data;
}
export async function createLocal({
  dir,
  origin,
  tokens,
  web,
  factory,
  remote,
}: Options) {
  mkdirSync(dir, { recursive: true });
  const users = new Map(
    Object.entries(tokens).map(([id, token]) => [
      "Bearer " + token,
      new LocalStore(join(dir, id + ".sqlite"), id),
    ]),
  );
  const stores = [...users.values()];
  const gateway = new Gateway(join(dir, "referee.sqlite"), stores, remote);
  const runner = new Runner(gateway, stores, factory);
  try {
    await runner.recover();
  } catch (error) {
    await gateway.close();
    stores.forEach((s) => s.close());
    throw error;
  }
  const app = Fastify({ logger: false, bodyLimit: 8192 });
  const streams = new Set<ServerResponse>();
  app.addHook("preClose", async () => {
    for (const stream of streams) stream.end();
  });
  const sweep = setInterval(() => {
    if (!runner.busy) void gateway.sync().catch(() => {});
  }, 2000);
  sweep.unref();
  app.addHook("onClose", async () => {
    clearInterval(sweep);
    await runner.stop();
    await gateway.close();
    stores.forEach((s) => s.close());
  });
  const current = (req: FastifyRequest) => {
    const store = users.get(req.headers.authorization ?? "");
    if (!store)
      throw new ArenaError(
        "SESSION",
        "会话无效，请使用终端输出的本机入口重新打开",
        401,
      );
    return store;
  };
  app.addHook("onRequest", async (req, reply) => {
    reply
      .header("Cache-Control", "no-store")
      .header("Referrer-Policy", "no-referrer")
      .header("X-Content-Type-Options", "nosniff")
      .header(
        "Content-Security-Policy",
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
      );
    if (
      req.headers.host !== new URL(origin).host ||
      (req.headers.origin && req.headers.origin !== origin) ||
      (req.method !== "GET" && req.headers.origin !== origin)
    )
      throw new ArenaError("ORIGIN", "仅允许本机同源请求", 403);
  });
  app.setErrorHandler((error, _, reply) => {
    if (error instanceof ArenaError)
      return reply
        .code(error.status)
        .send({ code: error.code, message: error.message });
    const status =
      error instanceof Error && "statusCode" in error ? error.statusCode : 500;
    if (typeof status === "number" && status < 500)
      return reply
        .code(status)
        .send({ code: "INVALID", message: "请求不合法或超出大小限制" });
    return reply.code(500).send({ code: "SERVICE", message: "本机服务异常" });
  });
  if (web && existsSync(join(web, "index.html"))) {
    app.get("/", async (_, reply) =>
      reply
        .type("text/html; charset=utf-8")
        .send(readFileSync(join(web, "index.html"))),
    );
    app.get<{ Params: { file: string } }>(
      "/assets/:file",
      async (req, reply) => {
        const { file } = req.params;
        if (
          !/^[a-zA-Z0-9_-]+\.(js|css)$/.test(file) ||
          !existsSync(join(web, "assets", file))
        )
          return reply.code(404).send();
        return reply
          .type(file.endsWith(".js") ? "application/javascript" : "text/css")
          .send(readFileSync(join(web, "assets", file)));
      },
    );
  }
  app.get("/local/state", async (req) => {
    const s = current(req);
    return { ...s.state(runner.busy), ...gateway.status(s) };
  });
  app.get("/local/match", async (req) => gateway.match(current(req)));
  app.post("/local/sync", async (req) => {
    const s = current(req);
    if (!runner.busy) await gateway.sync();
    return gateway.status(s);
  });
  app.get("/local/events", async (req, reply) => {
    const store = current(req);
    const { after } = parse(cursorSchema, req.query);
    reply.hijack();
    const res = reply.raw;
    streams.add(res);
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
    });
    res.write(": connected\n\n");
    const emit = ({ seq, kind }: { seq: number; kind: string }) =>
      res.write(
        "id: " + seq + "\ndata: " + JSON.stringify({ seq, kind }) + "\n\n",
      );
    for (const row of store.since(after ?? 0))
      emit({ seq: Number(row.seq), kind: String(row.kind) });
    store.updates.on("change", emit);
    const keepAlive = setInterval(() => res.write(": ping\n\n"), 15000);
    res.on("close", () => {
      streams.delete(res);
      clearInterval(keepAlive);
      store.updates.off("change", emit);
    });
  });
  app.post("/local/profiles", async (req) => {
    const store = current(req);
    const { profile, id } = parse(
      z.strictObject({
        profile: profileSchema,
        id: z.string().uuid().optional(),
      }),
      req.body,
    );
    validateEndpoint(profile.endpoint);
    if (
      profile.keyRef &&
      !profile.keyRef.startsWith("OPENARENA_" + store.identity + "_")
    )
      throw new ArenaError("KEY", "请使用当前身份专属的环境变量引用");
    return store.saveProfile(profile, id);
  });
  app.post("/local/choices", async (req) => {
    current(req).saveChoices(parse(choicesSchema, req.body));
    return { ok: true };
  });
  app.post("/local/strategy", async (req) => {
    const store = current(req);
    const value = parse(strategySchema, req.body);
    for (const role of ["author", "solver"] as const)
      merge(role, value, 1, emptyInstruction());
    store.saveStrategy(value);
    return { ok: true };
  });
  app.post("/local/jobs", async (req, reply) =>
    reply
      .code(202)
      .send(runner.start(current(req), parse(startSchema, req.body))),
  );
  app.post("/local/control", async (req) => {
    const store = current(req);
    const { id, text } = parse(
      z.strictObject({
        id: z.string().uuid(),
        text: z.string().trim().max(400).optional(),
      }),
      req.body,
    );
    runner.control(store, id, text);
    return { ok: true };
  });
  app.post("/local/read", async (req) => {
    current(req).read(
      parse(z.strictObject({ seq: z.int().positive() }), req.body).seq,
    );
    return { ok: true };
  });
  return app;
}
