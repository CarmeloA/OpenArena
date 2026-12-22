// Exercise the real Codex MCP client without asking a model to take a turn.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { join, resolve } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";

export function registration(room, seat, port) {
  const args = [
    resolve("apps/mcp/dist/index.js"),
    "--room",
    room,
    "--seat",
    seat,
    "--port",
    String(port),
  ];
  return `[mcp_servers.openarena]
command = ${JSON.stringify(process.execPath)}
args = ${JSON.stringify(args)}
startup_timeout_sec = 20
tool_timeout_sec = 10
`;
}
export async function codexDemo(room, port, waitForGuidance) {
  const home = resolve(".openarena", "codex", room);
  mkdirSync(home, { recursive: true });
  // A tool-only demo needs no Responses connection or provider credentials.
  const offline = `model_provider = "offline"
[model_providers.offline]
name = "OpenArena MCP only"
base_url = "http://127.0.0.1:1/v1"
wire_api = "responses"
supports_websockets = false

`;
  writeFileSync(
    join(home, "config.toml"),
    offline + registration(room, "B", port),
    {
      flag: "wx",
    },
  );
  const child = spawn("codex", ["app-server", "--stdio"], {
    cwd: home,
    windowsHide: true,
    env: {
      ...Object.fromEntries(
        Object.entries(process.env).filter(([key]) =>
          /^(PATH|PATHEXT|SystemRoot|TEMP|TMP|USERPROFILE|HOME|LOCALAPPDATA|APPDATA|COMSPEC|WINDIR|ProgramFiles|SystemDrive)$/i.test(
            key,
          ),
        ),
      ),
      CODEX_HOME: home,
    },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const pending = new Map();
  let seq = 0;
  function send(message) {
    child.stdin.write(JSON.stringify(message) + "\n");
  }
  function abort(error) {
    for (const waiter of pending.values()) waiter.reject(error);
  }
  child.once("error", abort);
  child.stdin.on("error", abort);
  child.once("exit", () => abort(Error("Codex 已退出")));
  createInterface({ input: child.stdout }).on("line", (line) => {
    const message = JSON.parse(line);
    if (message.method) {
      if (message.id != null)
        send({
          id: message.id,
          error: { code: -32601, message: "unsupported" },
        });
      return;
    }
    const waiter = pending.get(message.id);
    if (!waiter) return;
    if (message.error) waiter.reject(Error(message.error.message));
    else waiter.resolve(message.result);
  });
  async function rpc(method, params) {
    const id = ++seq;
    let timeout;
    try {
      return await new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        timeout = setTimeout(() => reject(Error(method + " 超时")), 30000);
        send({ id, method, params });
      });
    } finally {
      clearTimeout(timeout);
      pending.delete(id);
    }
  }
  try {
    const init = await rpc("initialize", {
      clientInfo: { name: "openarena_demo", version: "0.1.0" },
      capabilities: { experimentalApi: true },
    });
    send({ method: "initialized" });
    console.log("Codex 宿主已启动", init.userAgent?.split(" ")[0]);
    const { thread } = await rpc("thread/start", {
      cwd: home,
      ephemeral: true,
      sandbox: "read-only",
    });
    const threadId = thread.id;
    const { data } = await rpc("mcpServerStatus/list", {
      threadId,
      serverName: "openarena",
    });
    const entry = data.find((s) => s.name === "openarena");
    const names = Object.keys(entry?.tools ?? {}).sort();
    console.log("Codex 发现工具", names.join(", "), entry?.toolsError ?? "");
    assert.deepEqual(names, [
      "arena_cancel",
      "arena_report",
      "arena_start",
      "arena_status",
    ]);
    async function tool(name, args = {}) {
      const response = await rpc("mcpServer/tool/call", {
        threadId,
        server: "openarena",
        tool: name,
        arguments: args,
      });
      const result =
        response.structuredContent ?? JSON.parse(response.content[0].text);
      if (response.isError)
        throw Error(name + " " + result.code + " " + result.message);
      return result;
    }
    const initial = await tool("arena_status");
    assert.equal(initial.identity, "B");
    assert.equal(initial.room, room);
    if (process.argv.includes("--interactive")) {
      const { interact } = await import("./codex-console.mjs");
      return await interact(tool, waitForGuidance);
    }
    const { jobId } = await tool("arena_start", {
      role: "solver",
      profileId: "right-first",
      note: { text: "先向右探索" },
    });
    console.log("模拟解题 · 已受理", jobId);
    let job;
    for (let n = 0; n < 30; n++) {
      ({ job } = await tool("arena_status", { jobId }));
      if (job.reportSeq || job.phase === "failed") break;
      await sleep(200);
    }
    console.log("查询任务", job.phase);
    assert.equal(job.phase, "settled");
    const { reports } = await tool("arena_report", { jobId });
    assert.equal(reports.length, 1);
    assert.equal(reports[0].keyStep.shortBy, 2);
    assert.equal(reports[0].solverOutcome, "wrong");
    console.log("首轮未破解，第 1 步向右后差 2 步。");
    const retry = await tool("arena_start", {
      role: "solver",
      profileId: "down-first",
      practiceOf: reports[0].attemptId,
    });
    for (let n = 0; n < 30; n++) {
      const result = await tool("arena_report", { jobId: retry.jobId });
      if (result.reports.length) {
        assert.equal(result.reports[0].mode, "practice");
        assert.equal(result.reports[0].solverOutcome, "solved");
        console.log("模拟练习破解成功，保留首轮成绩。");
        const pendingId = await waitForGuidance(reports[0].attemptId);
        assert.equal(
          (await tool("arena_status", { jobId: pendingId })).job.phase,
          "waiting",
        );
        const cancel = await tool("arena_cancel", { jobId: pendingId });
        assert.equal(cancel.cancellationRequested, true);
        for (let i = 0; i < 30; i++) {
          const state = await tool("arena_status", { jobId: pendingId });
          if (
            state.job.phase === "cancelled" &&
            state.job.solverOutcome === "abandoned"
          ) {
            console.log("Codex 取消等待中的练习，原首轮仍只有一份战报。");
            assert.equal(
              (await tool("arena_report", { jobId })).reports.length,
              1,
            );
            return;
          }
          await sleep(200);
        }
        throw Error("未收到取消确认");
      }
      await sleep(200);
    }
    throw Error("未收到练习战报");
  } finally {
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 3000);
    timer.unref();
    child.once("exit", () => clearTimeout(timer));
  }
}
