import { setTimeout as sleep } from "node:timers/promises";
import { createInterface } from "node:readline";

// Interactive mode deliberately offers only the built-in offline profiles.
export async function interact(tool, waitForGuidance) {
  const lines = createInterface({ input: process.stdin });
  const menu =
    "1 出题  2 解题  3 进度  4 战报  5 准备可取消的练习  6 取消  7 换选手练习  0 退出";
  let jobId, cancelling;
  console.log("A 已发布。当前为 B · 模拟选手。建议依次输入 2、3、4、7、4。");
  console.log(menu);
  try {
    for await (const line of lines) {
      const command = line.trim();
      if (command === "0") break;
      try {
        // Let a fast follow-up see the local settlement. Tool calls stay asynchronous.
        if (jobId && ["4", "5", "7"].includes(command)) {
          for (let i = 0; i < 15; i++) {
            const { job, busy } = await tool("arena_status", { jobId });
            if (!busy || (job.phase === "waiting" && jobId !== cancelling))
              break;
            await sleep(100);
          }
        }
        if (command === "1" || command === "2") {
          const author = command === "1";
          const result = await tool("arena_start", {
            role: author ? "author" : "solver",
            profileId: author ? "down-first" : "right-first",
          });
          jobId = result.jobId;
          console.log("已受理", jobId);
        } else if (command === "3") {
          const data = await tool("arena_status", jobId ? { jobId } : {});
          console.log(data.job ?? data);
        } else if (command === "4") {
          const { reports } = await tool("arena_report");
          if (!reports.length) {
            console.log("暂时没有战报。可按 3 查进度，结算后再按 4。");
            continue;
          }
          console.table(
            reports.map((r) => ({
              任务: r.jobId,
              轮次: r.mode,
              解题结果: r.solverOutcome,
              耗时毫秒: r.elapsedMs,
              差几步: r.keyStep?.shortBy ?? "—",
            })),
          );
        } else if (command === "5" || command === "7") {
          const first = (
            await tool("arena_report", { limit: 20 })
          ).reports.find((r) => r.mode === "first" && r.role === "solver");
          if (!first) {
            console.log("请先按 2 完成首轮解题。");
            continue;
          }
          jobId =
            command === "5"
              ? await waitForGuidance(first.attemptId)
              : (
                  await tool("arena_start", {
                    role: "solver",
                    profileId: "down-first",
                    practiceOf: first.attemptId,
                  })
                ).jobId;
          console.log(
            command === "5"
              ? "练习已在本机等待指导，45 秒内按 6 取消"
              : "练习已受理",
            jobId,
          );
        } else if (command === "6" && jobId) {
          const result = await tool("arena_cancel", { jobId });
          cancelling = jobId;
          console.log(
            result.cancellationRequested
              ? "取消请求已送达，按 4 查战报。"
              : "请按 3 查进度。",
          );
        }
      } catch (error) {
        console.error(error.message);
      }
      console.log(menu);
    }
  } finally {
    lines.close();
  }
}
