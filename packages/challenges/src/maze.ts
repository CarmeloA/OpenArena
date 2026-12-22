import {
  answerSchema,
  publicMazeSchema,
  ArenaError,
  type Point,
  type Failure,
  type Verdict,
} from "@openarena/protocol";
import { submissionSchema, type Submission } from "@openarena/protocol/author";
import type { ChallengeModule } from "./index.js";

const directions: Record<string, Point> = {
  U: { x: 0, y: -1 },
  D: { x: 0, y: 1 },
  L: { x: -1, y: 0 },
  R: { x: 1, y: 0 },
};
type Board = Pick<Submission, "grid" | "maxSteps">;
const rules =
  "左上角 (0,0)，UDLR 上下左右各走一格。允许回访，禁止穿墙和越界。在步数上限内首次到达 G，立即结束。";

function locate(grid: string[], token: "S" | "G"): Point {
  const index = grid.join("").indexOf(token);
  return { x: index % grid[0]!.length, y: Math.floor(index / grid[0]!.length) };
}

// Witness verification and answer judging use precisely the same transition rules.
function walk({ grid, maxSteps }: Board, moves: string): Verdict {
  let current = locate(grid, "S");
  const replay = [current];
  const fail = (
    reason: Failure["reason"],
    step: number,
    at: Point,
  ): Verdict => ({
    outcome: "wrong",
    replay,
    failure: { reason, step, ...at },
  });

  for (let i = 0; i < moves.length; i++) {
    const delta = directions[moves[i]!]!;
    const next = { x: current.x + delta.x, y: current.y + delta.y };
    const cell = grid[next.y]?.[next.x];
    const step = i + 1;
    if (step > maxSteps) return fail("STEP_LIMIT", step, next);
    if (cell === undefined) return fail("OUT_OF_BOUNDS", step, next);
    if (cell === "#") return fail("WALL", step, next);
    replay.push(next);
    current = next;
    if (cell === "G") {
      return step === moves.length
        ? { outcome: "solved", replay }
        : fail("EARLY_GOAL", step, next);
    }
  }
  return fail("NOT_AT_GOAL", moves.length, current);
}

// One reverse BFS gives both the shortest distance and the post-game explanation.
function distances(grid: string[]) {
  const goal = locate(grid, "G");
  const cost = grid.map((row) => Array<number>(row.length).fill(Infinity));
  cost[goal.y]![goal.x] = 0;
  const queue = [goal];
  for (let i = 0; i < queue.length; i++) {
    const p = queue[i]!;
    for (const d of Object.values(directions)) {
      const x = p.x + d.x,
        y = p.y + d.y;
      if (cost[y]?.[x] !== Infinity || grid[y]![x] === "#") continue;
      cost[y]![x] = cost[p.y]![p.x]! + 1;
      queue.push({ x, y });
    }
  }
  return ({ x, y }: Point) => cost[y]![x]!;
}

const positive: Submission = {
  type: "maze.v1",
  grid: ["S..#G", ".#.#.", ".#.#.", ".###.", "....."],
  maxSteps: 12,
  witness: "DDDDRRRRUUUU",
};
const alternate: Submission = {
  type: "maze.v1",
  grid: ["S...", "....", "....", "...G"],
  maxSteps: 6,
  witness: "RRRDDD",
};

export const mazeV1 = {
  type: "maze.v1",
  version: 1,
  inputSchema: submissionSchema,
  publicSchema: publicMazeSchema,
  answerSchema,
  proof: ({ witness }) => ({ witness }),
  firstMove: ({ moves }) => moves[0]!,
  examples: { positive, alternate, negative: { ...positive, maxSteps: 11 } },
  validate(input, limits = { minDistance: 6, slack: 4 }) {
    const parsed = submissionSchema.safeParse(input);
    if (!parsed.success)
      throw new ArenaError(
        "BAD_PUZZLE",
        "请检查地图大小、字符、步数、证明格式和多余字段",
      );
    const submission = parsed.data;
    const { grid, maxSteps, witness } = submission;
    if (grid.some((row) => row.length !== grid[0]!.length))
      throw new ArenaError("RAGGED", "地图行宽必须一致");
    if (["S", "G"].some((c) => grid.join("").split(c).length !== 2)) {
      throw new ArenaError("ENDPOINTS", "地图必须各有一个 S 和 G");
    }
    const proof = walk(submission, witness);
    const distance = distances(grid)(locate(grid, "S"));
    if (!Number.isFinite(distance))
      throw new ArenaError("UNREACHABLE", "终点不可达");
    if (proof.failure)
      throw new ArenaError(
        "BAD_PROOF",
        "证明第 " + proof.failure.step + " 步无效 " + proof.failure.reason,
      );
    if (
      distance < limits.minDistance ||
      maxSteps < distance ||
      maxSteps > distance + limits.slack
    ) {
      throw new ArenaError(
        "DIFFICULTY",
        "最短距离或允许的额外步数不符合收录条件",
      );
    }
    return { submission, distance };
  },
  canonical({ type, grid, maxSteps }) {
    return JSON.stringify([type, grid, maxSteps]);
  },
  project(id, { type, grid, maxSteps }) {
    return { id, type, grid: [...grid], maxSteps, rules };
  },
  judge(view: Board, input) {
    const answer = answerSchema.safeParse(input);
    if (!answer.success)
      throw new ArenaError(
        "BAD_ANSWER",
        "答案只能包含 moves，限 1–64 个 UDLR 字符",
      );
    const verdict = walk(view, answer.data.moves);
    if (verdict.outcome === "wrong") {
      const distance = distances(view.grid);
      for (const [step, point] of verdict.replay.entries()) {
        const required = distance(point),
          remaining = view.maxSteps - step;
        if (required > remaining) {
          verdict.key = { step, ...point, required, remaining };
          break;
        }
      }
    }
    return verdict;
  },
  events(verdict) {
    const events = [];
    if (verdict.key)
      events.push({ kind: "budget_lost", step: verdict.key.step });
    if (verdict.failure)
      events.push({ kind: verdict.failure.reason, step: verdict.failure.step });
    else events.push({ kind: "goal", step: verdict.replay.length - 1 });
    return events;
  },
} satisfies ChallengeModule;
