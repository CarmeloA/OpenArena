import {
  ArenaError,
  type Answer,
  type PublicChallenge,
} from "@openarena/protocol";
import type { Submission } from "@openarena/protocol/author";

export interface Budget {
  readonly deadline: number;
  readonly signal: AbortSignal;
}

export interface Adapter {
  probe(budget: Budget): Promise<void>;
  generateChallenge(budget: Budget, correction?: string): Promise<Submission>;
  solve(view: PublicChallenge, budget: Budget): Promise<Answer>;
}

export function checkBudget({ deadline, signal }: Budget) {
  if (signal.aborted) throw new ArenaError("CANCELLED", "已取消脚本任务");
  if (Date.now() >= deadline)
    throw new ArenaError("TIMEOUT", "脚本任务已超过截止时间");
}

// Offline fixtures. Neither solver imports the judge or reads the author's proof.
export class ScriptAdapter implements Adapter {
  constructor(private readonly plan: "down-first" | "right-first") {}

  async probe(budget: Budget) {
    checkBudget(budget);
  }

  async generateChallenge(budget: Budget): Promise<Submission> {
    checkBudget(budget);
    return {
      type: "maze.v1",
      grid: ["S..#G", ".#.#.", ".#.#.", ".###.", "....."],
      maxSteps: 12,
      witness: "DDDDRRRRUUUU",
    };
  }

  async solve(view: PublicChallenge, budget: Budget): Promise<Answer> {
    checkBudget(budget);
    if (this.plan === "right-first") return { moves: "RRR" };
    // Simple greedy walk, no search, no backtracking.
    const directions = [
      ["D", 0, 1],
      ["R", 1, 0],
      ["U", 0, -1],
      ["L", -1, 0],
    ] as const;
    const seen = new Set<string>();
    let y = view.grid.findIndex((row) => row.includes("S")),
      x = view.grid[y]!.indexOf("S");
    let moves = "";
    while (moves.length < view.maxSteps && view.grid[y]![x] !== "G") {
      checkBudget(budget);
      seen.add(x + "," + y);
      const next = directions.find(([, dx, dy]) => {
        const cell = view.grid[y + dy]?.[x + dx];
        return cell && cell !== "#" && !seen.has(x + dx + "," + (y + dy));
      });
      if (!next) break;
      moves += next[0];
      x += next[1];
      y += next[2];
    }
    if (!moves) throw new ArenaError("NO_MOVE", "脚本找不到可走的第一步");
    return { moves };
  }
}
