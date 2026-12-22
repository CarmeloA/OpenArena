import { parseArgs } from "node:util";
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { createServer } from "node:net";
import {
  inviteSchema,
  roomSchema,
  seatSchema,
  secretSchema,
} from "@openarena/protocol/room";
import { connect, Remote, secret } from "./remote.js";
import { createLocal } from "./index.js";

const { values } = parseArgs({
  options: {
    invite: { type: "string" },
    name: { type: "string" },
    seat: { type: "string" },
    port: { type: "string" },
  },
});
const invite = values.invite
  ? inviteSchema.parse(JSON.parse(readFileSync(values.invite, "utf8")))
  : undefined;
const seat = seatSchema.parse(invite?.seat ?? values.seat);
const name = roomSchema.shape.name.parse(invite?.room.name ?? values.name);
const port = roomSchema.shape.port.parse(
  Number(values.port ?? (seat === "A" ? 4497 : 4498)),
);
const host = "127.0.0.1",
  origin = "http://" + host + ":" + port;
const dir = resolve(".openarena", "clients", name, seat);
const check = createServer();
await new Promise<void>((done, reject) => {
  check.once("error", () =>
    reject(Error("本机端口已占用，请检查已启动的客户端或用 --port 更换端口")),
  );
  check.listen(port, host, () => check.close(() => done()));
});
const connection = await connect(dir, invite);
if (connection.room.name !== name || connection.seat !== seat)
  throw Error("本机房间配置不匹配");
const sessionFile = join(dir, "browser.txt");
if (!existsSync(sessionFile))
  writeFileSync(sessionFile, secret(), { mode: 0o600, flag: "wx" });
const browserKey = secretSchema.parse(readFileSync(sessionFile, "utf8"));
const app = await createLocal({
  dir,
  origin,
  tokens: { [seat]: browserKey },
  web: resolve("apps/web/dist"),
  remote: new Remote(connection),
});
try {
  await app.listen({ host, port });
  const path = join(dir, "start.html");
  writeFileSync(
    path,
    `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>OpenArena · ${name} · ${seat}</title>
  <style>body{background:#141324;color:white;text-align:center;font:18px system-ui;margin:20vh 0}a{display:inline-block;padding:18px 32px;background:#7753ef;color:white;border-radius:12px;text-decoration:none}</style>
  <h1>OpenArena · ${name}</h1><a rel="noreferrer" href="${origin}/#${browserKey}">进入身份 ${seat}</a>
  <p>仅在本机打开，请勿分享此文件。</p></html>`,
    { mode: 0o600 },
  );
  console.log(`房间 ${name} · 本机身份 ${seat} · 请在浏览器打开 ${path}`);
  process.send?.("ready");
} catch (e) {
  await app.close();
  throw e;
}
