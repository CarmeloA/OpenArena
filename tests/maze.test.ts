import { describe, expect, it } from "vitest";
import { mazeV1 } from "@openarena/challenges";
import { answerSchema, publicMazeSchema } from "@openarena/protocol";

const trap = {
  type: "maze.v1" as const,
  grid: ["S..#G", ".#.#.", ".#.#.", ".###.", "....."],
  maxSteps: 12,
  witness: "DDDDRRRRUUUU",
};
const open = {
  type: "maze.v1" as const,
  grid: ["S...", "....", "....", "...G"],
  maxSteps: 6,
  witness: "RRRDDD",
};
const judge = (moves: string) => mazeV1.judge(trap, { moves });

describe("maze.v1 验收基准", () => {
  it("矩形地图从非左上角出发，允许恰好用尽额外四步", () => {
    const puzzle = {
      ...open,
      grid: ["....G", ".....", ".....", ".S..."],
      maxSteps: 10,
      witness: "LRLRUUURRR",
    };
    expect(mazeV1.validate(puzzle).distance).toBe(6);
    const verdict = mazeV1.judge(puzzle, { moves: puzzle.witness });
    expect(verdict.replay[0]).toEqual({ x: 1, y: 3 });
    expect(verdict.replay.at(-1)).toEqual({ x: 4, y: 0 });
    expect(verdict.outcome).toBe("solved");
  });
  it("8×8 与 64 字符合法，非法超过步数的路线在第 K+1 步失败", () => {
    const puzzle = {
      ...open,
      grid: ["S.......", ...Array<string>(6).fill("........"), ".......G"],
      maxSteps: 14,
      witness: "RRRRRRRDDDDDDD",
    };
    expect(mazeV1.validate(puzzle).distance).toBe(14);
    expect(
      mazeV1.judge(puzzle, { moves: "RL".repeat(32) }).failure,
    ).toMatchObject({ step: 15, reason: "STEP_LIMIT" });
  });
  it("样例距离为 12，公开投影只有白名单字段", () => {
    expect(mazeV1.validate(trap).distance).toBe(12);
    const view = mazeV1.project("m1", trap);
    expect(Object.keys(view).sort()).toEqual([
      "grid",
      "id",
      "maxSteps",
      "rules",
      "type",
    ]);
    expect(publicMazeSchema.parse(view)).toEqual(view);
    expect(judge(trap.witness).outcome).toBe("solved");
  });

  it("第一步右转即差两步，回放保留实际走过的位置和撞墙点", () => {
    expect(judge("RRR")).toMatchObject({
      outcome: "wrong",
      key: { step: 1, x: 1, y: 0, required: 13, remaining: 11 },
      failure: { step: 3, x: 3, y: 0, reason: "WALL" },
      replay: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 2, y: 0 },
      ],
    });
  });

  it("开放地图接受另一条等长路线，也允许回访和非最短解", () => {
    expect(mazeV1.validate(open).distance).toBe(6);
    for (const moves of ["RRRDDD", "DDDRRR"]) {
      expect(mazeV1.judge(open, { moves }).outcome).toBe("solved");
    }
    const longer = { ...open, maxSteps: 8, witness: "RLRRRDDD" };
    expect(mazeV1.validate(longer).distance).toBe(6);
    expect(mazeV1.judge(longer, { moves: longer.witness }).outcome).toBe(
      "solved",
    );
  });

  it.each([
    ["无解", { grid: ["S###", "####", "....", "...G"] }],
    ["伪造证明", { witness: "RRR" }],
    ["缺少证明", { witness: undefined }],
    ["步数不足", { maxSteps: 11 }],
    ["预算太宽", { maxSteps: 17 }],
    ["非法字符", { grid: ["S..G", "....", "..?.", "...."] }],
    ["行宽不一", { grid: ["S...", ".....", "....", "...G"] }],
    ["重复起点", { grid: ["S...", "S...", "....", "...G"] }],
    ["缺少终点", { grid: ["S...", "....", "....", "...."] }],
    ["过小", { grid: ["S...", "....", "...G"] }],
    ["过大", { grid: ["S........", ".........", ".........", "........G"] }],
    ["非整数", { maxSteps: 12.5 }],
    ["超过上限", { maxSteps: 65 }],
    ["零步", { maxSteps: 0 }],
    ["未知字段", { strategy: "private" }],
    ["未支持版本", { type: "maze.v2" }],
    [
      "太短",
      { grid: ["S.G.", "....", "....", "...."], maxSteps: 2, witness: "RR" },
    ],
    ["提前到达", { maxSteps: 14, witness: trap.witness + "DU" }],
  ])("拒绝发布 %s", (_, patch) => {
    expect(() => mazeV1.validate({ ...trap, ...patch })).toThrow();
  });

  it("收录阈值可配置", () => {
    expect(() => mazeV1.validate(open, { minDistance: 7, slack: 4 })).toThrow();
    expect(() =>
      mazeV1.validate({ ...open, maxSteps: 8 }, { minDistance: 6, slack: 1 }),
    ).toThrow();
  });

  it.each([
    ["L", "OUT_OF_BOUNDS", 1, -1, 0],
    ["RD", "WALL", 2, 1, 1],
    ["DD", "NOT_AT_GOAL", 2, 0, 2],
    ["RL".repeat(7), "STEP_LIMIT", 13, 1, 0],
    [trap.witness + "D", "EARLY_GOAL", 12, 4, 0],
  ] as const)("报告第一个失败位置 %#", (moves, reason, step, x, y) => {
    expect(judge(moves).failure).toEqual({ reason, step, x, y });
  });

  it.each([
    { moves: "U X" },
    { moves: "D".repeat(65) },
    { moves: 123 },
    { moves: "D", hint: true },
  ])("拒绝不符合协议的答案 %#", (answer) =>
    expect(answerSchema.safeParse(answer).success).toBe(false),
  );
});
