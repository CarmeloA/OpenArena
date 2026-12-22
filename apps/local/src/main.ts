import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { resolve, join } from "node:path";
import { createLocal } from "./index.js";
import { createServer } from "node:net";

const port = Number(process.env.OPENARENA_PORT ?? 4397);
const host = "127.0.0.1";
const origin = "http://" + host + ":" + port;
// Do not run crash recovery against a live instance's jobs.
const check = createServer();
await new Promise<void>((done, reject) => {
  check.once("error", () =>
    reject(
      new Error(
        "本机端口 " +
          port +
          " 正在使用。若已启动，请直接打开 .openarena/start.html。",
      ),
    ),
  );
  check.listen(port, host, () => check.close(() => done()));
});
const dir = resolve(".openarena", "local");
mkdirSync(dir, { recursive: true });
const file = join(dir, "sessions.json");
const secret = () => randomBytes(32).toString("base64url");
if (!existsSync(file))
  writeFileSync(file, JSON.stringify({ A: secret(), B: secret() }), {
    mode: 0o600,
    flag: "wx",
  });
const tokens = JSON.parse(readFileSync(file, "utf8")) as Record<
  "A" | "B",
  string
>;
if (
  tokens.A === tokens.B ||
  ![tokens.A, tokens.B].every((t) => /^[a-zA-Z0-9_-]{43}$/.test(t))
)
  throw new Error("本机会话文件无效");
const app = await createLocal({
  dir,
  origin,
  tokens,
  web: resolve("apps/web/dist"),
});
try {
  await app.listen({ host, port });
  const links = Object.entries(tokens).map(([id, token]) => ({
    id,
    url: origin + "/#" + token,
  }));
  console.log("OpenArena · 本机双身份演示，入口含会话令牌，请勿分享");
  for (const { id, url } of links) console.log("身份 " + id + "  " + url);
  writeFileSync(
    resolve(".openarena/start.html"),
    `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>OpenArena 本机入口</title>
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <style>body{background:radial-gradient(ellipse at 50% 30%,#262147,#0c0d17 70%);color:#faf8ff;text-align:center;font:16px system-ui;min-height:100vh;box-sizing:border-box;padding:18vh 18px 0;margin:0}a{display:inline-block;padding:20px 36px;background:#7852ed;border-radius:14px;color:white;margin:12px;text-decoration:none;font-weight:600}a:hover{background:#926afa}p{color:#c2bcdd;line-height:1.7}h1{font-size:42px}</style>
  <h1>OpenArena</h1><p>本机双身份 · 分别打开两个窗口，一人出题，一人解题。</p>
  ${links.map((l) => '<a target="_blank" rel="noopener" href="' + l.url + '">进入身份 ' + l.id + "</a>").join("")}
  <p>先在项目目录运行 npm.cmd run dev。入口仅供本机使用，请勿分享。</p></html>`,
  );
} catch (e) {
  await app.close();
  throw e;
}
