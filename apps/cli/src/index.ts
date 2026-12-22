import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { ScriptAdapter } from "@openarena/adapters";
import { ArenaError, type Report, type Failure } from "@openarena/protocol";
import {
  actors,
  compete,
  openSession,
  publishWithRepair,
  type Actor,
} from "./session.js";

const home = ".openarena";
const latest = join(home, "latest");
const outcome: Record<Report["outcome"], string> = {
  solved: "破解成功",
  wrong: "未破解",
  timeout: "超时",
  abandoned: "已放弃",
  invalid: "服务异常，本局无效",
};
const reason: Record<Failure["reason"], string> = {
  WALL: "撞墙",
  OUT_OF_BOUNDS: "越界",
  STEP_LIMIT: "超过步数",
  EARLY_GOAL: "提前到达终点",
  NOT_AT_GOAL: "未到终点",
};

function printReports(actor: Actor, reports: Report[]) {
  console.log("\n【模拟 · " + actor + "】共 " + reports.length + " 条战报");
  if (actor === "author") {
    const first = reports.filter((r) => r.mode === "first");
    const right = first.filter((r) => r.firstMove === "R");
    console.log(
      `  首轮 ${first.length} 人，${first.filter((r) => r.outcome === "solved").length} 人破解。首步向右的 ${right.length} 人中，${right.filter((r) => r.outcome === "wrong").length} 人提交了错误路线。`,
    );
  }
  for (const r of reports) {
    const first = r.firstMove ? "，首步 " + r.firstMove : "";
    console.log(
      `  #${r.seq} ${r.player} ${r.mode === "first" ? "首轮" : "练习"} · ${outcome[r.outcome]}${first}，用时 ${r.settledAt - r.claimedAt} ms`,
    );
    if (r.key) {
      const { step, x, y, required, remaining } = r.key;
      console.log(
        `  差 ${required - remaining} 步。第 ${step} 步到 (${x},${y}) 后至少还需 ${required} 步，只剩 ${remaining} 步。`,
      );
    }
    if (r.failure) {
      const { step, x, y } = r.failure;
      console.log(
        `  第 ${step} 步在 (${x},${y}) ${reason[r.failure.reason]}。`,
      );
    }
  }
}

async function readReports(run: string, actor: Actor) {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(run))
    throw new Error("演示编号无效");
  const path = join(home, run + ".sqlite");
  if (!existsSync(path))
    throw new Error("找不到指定演示，请先运行 npm.cmd run demo");
  const session = openSession(path);
  try {
    const page = await session.reports(actor);
    printReports(actor, page.reports);
    return page.reports;
  } finally {
    await session.close();
  }
}

async function demo() {
  mkdirSync(home, { recursive: true });
  const run = randomUUID();
  const session = openSession(join(home, run + ".sqlite"));
  const { signal } = new AbortController();
  console.log("OpenArena M1 · maze.v1 · 离线脚本模拟");
  console.log("演示编号 " + run);
  try {
    const { id } = await publishWithRepair(
      new ScriptAdapter("down-first"),
      session.publish,
      { deadline: Date.now() + 30000, signal },
    );
    console.log("author 已发布，等待挑战 · 题号 " + id);
    for (const [actor, plan, expected] of [
      ["solver-a", "down-first", "solved"],
      ["solver-b", "right-first", "wrong"],
    ] as const) {
      const { attempt, result } = await compete(
        session,
        actor,
        new ScriptAdapter(plan),
        signal,
      );
      if (attempt.challenge.id !== id || result.outcome !== expected)
        throw new Error("演示结果与基准不符");
      if (actor === "solver-a") {
        console.log("公开题面 · 最多 " + attempt.challenge.maxSteps + " 步");
        console.log(attempt.challenge.grid.join("\n"));
      }
      console.log(actor + " 已领取并交卷 · " + outcome[result.outcome]);
      printReports(actor, (await session.reports(actor)).reports);
    }
  } finally {
    await session.close();
  }
  console.log("\n关闭并重新打开裁判数据库，查询出题方战报");
  const persisted = await readReports(run, "author");
  if (
    persisted.length !== 2 ||
    persisted[0]?.outcome !== "solved" ||
    persisted[1]?.outcome !== "wrong"
  ) {
    throw new Error("重启后战报与首轮不一致");
  }
  writeFileSync(latest, run);
  console.log("\n再次查询可运行 npm.cmd run reports -- author " + run);
}

async function main() {
  const [command, actor = "author", run] = process.argv.slice(2);
  if (command === "demo") return demo();
  if (command === "reports" && actors.some((a) => a === actor)) {
    if (!run && !existsSync(latest))
      throw new Error("请先运行 npm.cmd run demo");
    await readReports(
      run ?? readFileSync(latest, "utf8").trim(),
      actor as Actor,
    );
    return;
  }
  throw new Error(
    "用法 npm.cmd run demo 或 npm.cmd run reports -- [author|solver-a|solver-b] [演示编号]",
  );
}

main().catch((error: unknown) => {
  console.error(
    error instanceof ArenaError
      ? error.code + " " + error.message
      : error instanceof Error
        ? error.message
        : "演示运行失败",
  );
  process.exitCode = 1;
});
