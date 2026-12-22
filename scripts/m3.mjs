// Three isolated Node processes using the same commands as the two-machine demo.
import { fork } from "node:child_process";
import { once } from "node:events";
import { resolve, join } from "node:path";
import { readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";

const codex = process.argv.includes("--codex");
const verify = codex || process.argv.includes("--verify");
const compact = process.argv.includes("--compact");
const name = verify
  ? "check-" + randomUUID().slice(0, 8)
  : compact
    ? "mini"
    : "demo";
const base = verify ? 4597 : compact ? 4697 : 4497;
const root = resolve(".openarena");
const dir = (seat) => join(root, "clients", name, seat);
const children = new Set();
let stopping = false;
async function spawn(file, args) {
  const child = fork(file, args, {
    stdio: ["ignore", "inherit", "inherit", "ipc"],
  });
  children.add(child);
  child.once("exit", () => children.delete(child));
  await new Promise((ok, fail) => {
    const timeout = setTimeout(() => fail(Error("进程启动超时")), 20000);
    child.once("error", fail);
    child.once("exit", () => {
      clearTimeout(timeout);
      fail(Error("无法启动 " + file));
    });
    child.once("message", (m) => {
      clearTimeout(timeout);
      if (m === "ready") ok();
      else fail(Error("启动失败"));
    });
  });
  return child;
}
const host = () =>
  spawn("apps/referee/dist/host.js", [
    "--name",
    name,
    "--port",
    String(base + 2),
  ]);
const port = (seat) => base + (seat === "A" ? 0 : 1);
const client = (seat) =>
  spawn("apps/local/dist/client.js", [
    "--port",
    String(port(seat)),
    "--invite",
    join(root, "rooms", name, seat + ".invite.json"),
  ]);
const origin = (seat) => "http://127.0.0.1:" + port(seat);
const key = (seat) => readFileSync(join(dir(seat), "browser.txt"), "utf8");
async function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exit = once(child, "exit");
  child.kill();
  await exit;
}
async function close() {
  if (stopping) return;
  stopping = true;
  await Promise.all([...children].map(stop));
}
process.on("SIGINT", () => void close());
process.on("SIGTERM", () => void close());
async function api(seat, path = "state", payload) {
  const res = await fetch(origin(seat) + "/local/" + path, {
    method: payload ? "POST" : "GET",
    headers: {
      origin: origin(seat),
      authorization: "Bearer " + key(seat),
      ...(payload ? { "content-type": "application/json" } : {}),
    },
    ...(payload ? { body: JSON.stringify(payload) } : {}),
    signal: AbortSignal.timeout(5000),
  });
  assert.ok(res.ok, "本机请求失败 " + res.status);
  return res.json();
}
async function waitFor(seat, predicate) {
  for (let i = 0; i < 100; i++) {
    const state = await api(seat);
    if (predicate(state)) return state;
    await sleep(100);
  }
  throw Error("等待客户端状态超时 " + seat);
}
async function run() {
  const referee = await host();
  const a = await client("A");
  const b = await client("B");
  if (!verify) {
    const path = join(root, compact ? "mini.html" : "m3.html");
    const links = ["A", "B"]
      .map(
        (seat) =>
          `<a target="_blank" rel="noopener noreferrer" href="${origin(seat)}/#${key(seat)}">身份 ${seat} · ${seat === "A" ? "出题" : "解题"} →</a>`,
      )
      .join("");
    writeFileSync(
      path,
      `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>OpenArena · 邀请房间</title>
      <style>body{margin:0;min-height:100vh;background:radial-gradient(ellipse at top,#302659,#0c0d17 75%);color:#f7f5ff;text-align:center;font:16px system-ui}main{margin:auto;padding:18vh 20px}small{color:#77efd3;letter-spacing:3px}h1{font-size:40px}a{display:inline-block;padding:21px 36px;margin:12px;border-radius:14px;background:#805bee;color:white;text-decoration:none;font-weight:bold}a+a{background:#93e9d4;color:#122b33}p{line-height:1.8;color:#c1badb}</style>
      <main><small>OPENARENA</small><h1>限步迷局</h1><p>先用 A 出题，再用 B 解题。</p>${links}
      <p>房间 ${name} · 本机演示入口，请勿转发。</p></main></html>`,
      { mode: 0o600 },
    );
    console.log("本机三进程演示已就绪，请打开 " + path + "。按 Ctrl+C 结束。");
    await Promise.race([...children].map((c) => once(c, "exit")));
    return;
  }
  const task = (role, text) => ({
    role,
    note: { text, hard: {}, level: "prefer" },
    consent: false,
    manual: false,
    profileId: "down-first",
  });
  await api("A", "jobs", task("author", "A-only"));
  await waitFor("A", (s) => !s.busy && s.jobs[0]?.phase === "published");
  await stop(a);
  console.log("通过：A 已发布并退出，裁判和 B 仍运行");
  if (codex) {
    const { codexDemo } = await import("./codex-host.mjs");
    return codexDemo(name, port("B"), async (practiceOf) => {
      const { id } = await api("B", "jobs", {
        ...task("solver", "private-turn"),
        practiceOf,
        manual: true,
      });
      await waitFor(
        "B",
        (s) => s.jobs[0]?.id === id && s.jobs[0].phase === "waiting",
      );
      return id;
    });
  }
  const { id } = await api("B", "jobs", {
    ...task("solver", "B-only"),
    manual: true,
  });
  await waitFor("B", (s) => s.jobs[0]?.phase === "waiting");
  await stop(referee);
  await api("B", "control", { id, text: "先向下" });
  await waitFor("B", (s) => !s.busy && s.room.queued === 1 && !s.room.online);
  console.log("通过：裁判进程停止后，B 保留一份待确认答案");
  await host();
  await api("B", "sync", {});
  const answer = await waitFor("B", (s) => !s.busy && s.reports.length === 1);
  assert.equal(answer.reports[0].outcome, "solved");
  assert.equal(answer.room.queued, 0);
  assert.doesNotMatch(JSON.stringify(answer), /A-only|witness|DDDDRRRR/);
  console.log("通过：B 独立领取并完成首轮，交卷已确认");
  await stop(b);
  await client("A");
  for (let i = 0; i < 3; i++) await api("A", "sync", {});
  const restored = await api("A");
  assert.equal(restored.reports.length, 1);
  assert.equal(restored.reports[0].attemptId, answer.reports[0].attemptId);
  assert.equal(restored.reports[0].read, false);
  assert.doesNotMatch(JSON.stringify(restored), /B-only|witness|replay/);
  console.log(
    "通过：A 重新启动，重复同步后仍只有 1 条未读战报，事件序号 " +
      restored.room.cursor,
  );
}
try {
  await run();
} finally {
  await close();
}
