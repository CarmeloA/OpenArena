import type { PublicChallenge } from "@openarena/protocol";
import type { Submission } from "@openarena/protocol/author";
import { ScriptAdapter, checkBudget, type Budget } from "./base.js";

// Vary only interior cells. The outside route stays open and the two columns
// next to it keep the top shortcut blocked. No referee search is used here.
export class OfflinePlayer extends ScriptAdapter {
  constructor(
    plan: "down-first" | "right-first",
    private readonly settings: {
      size?: number | undefined;
      seed: number;
      text: string;
    },
  ) {
    super(plan);
  }
  override async generateChallenge(budget: Budget): Promise<Submission> {
    checkBudget(budget);
    const { seed, text } = this.settings;
    const n = this.settings.size ?? (/小巧|紧凑/.test(text) ? 4 : 5);
    const grid = Array.from({ length: n }, (_, y) =>
      Array.from({ length: n }, (_, x) => {
        if (y === 0)
          return x === 0 ? "S" : x === n - 1 ? "G" : x === n - 2 ? "#" : ".";
        if (x === 0 || x === n - 1 || y === n - 1) return ".";
        if (x === n - 2) return "#";
        const bit = (y - 1) * (n - 3) + x - 1;
        return (Math.floor(seed / 2 ** bit) % 2 === 1) !==
          (x === 2 && y < n - 2)
          ? "."
          : "#";
      }).join(""),
    );
    const leg = n - 1;
    return {
      type: "maze.v1",
      grid,
      maxSteps: 3 * leg + (Math.floor(seed / 2 ** ((n - 2) * (n - 3))) % 5),
      witness: "D".repeat(leg) + "R".repeat(leg) + "U".repeat(leg),
    };
  }
  override async solve(view: PublicChallenge, budget: Budget) {
    const direction = [...this.settings.text.matchAll(/先向(下|右)/g)].at(
      -1,
    )?.[1];
    if (direction)
      return new ScriptAdapter(
        direction === "下" ? "down-first" : "right-first",
      ).solve(view, budget);
    return super.solve(view, budget);
  }
}
