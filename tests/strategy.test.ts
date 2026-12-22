import { it, expect } from "vitest";
import {
  merge,
  checkMap,
  checkRoute,
  choose,
  emptyInstruction,
  defaultStrategy,
  scripts,
  instructionText,
} from "@openarena/strategy";
import { mazeV1 } from "@openarena/challenges";
import { OfflinePlayer } from "@openarena/adapters";

const view = mazeV1.project("test", mazeV1.examples.alternate);
it("版本化指导分层合并，自然语言不生成硬条件", () => {
  const s = defaultStrategy();
  s.common.text = "必须先向右";
  const g = merge(
    "solver",
    s,
    8,
    { ...emptyInstruction(), text: "先向下", level: "suggest" },
    "先向左",
  );
  expect(g.hard).toEqual({});
  expect(g.layers.map((l) => [l.source, l.version])).toEqual([
    ["common", 8],
    ["solver", 8],
    ["turn", 1],
    ["supplement", 1],
  ]);
  expect(instructionText(g)).not.toContain(s.author.text);
  expect(instructionText(g).indexOf("向下")).toBeLessThan(
    instructionText(g).indexOf("向左"),
  );
});
it("通用和本局硬条件取交集，尺寸和方向冲突均被拒绝", () => {
  const s = defaultStrategy();
  s.common.hard = { size: 5, first: "R", noRepeat: true };
  const a = merge("author", s, 1, emptyInstruction());
  expect(() => checkMap(view.grid, a)).toThrow(/5×5/);
  const g = merge("solver", s, 1, emptyInstruction());
  expect(() => checkRoute(view, "RL", g)).toThrow(/第 2 步重复经过 \(0,0\)/);
  expect(() => checkRoute(view, "DDD", g)).toThrow(/第 1 步/);
  expect(() =>
    merge("author", s, 1, { ...emptyInstruction(), hard: { size: 4 } }),
  ).toThrow(/冲突/);
  expect(() =>
    merge("solver", s, 1, { ...emptyInstruction(), hard: { first: "D" } }),
  ).toThrow(/冲突/);
});
it("本次优先于角色，角色优先于默认，明确指定不可用时不回退", () => {
  const choices = { default: "right-first", author: "down-first" };
  expect(choose(scripts, choices, "author", "right-first").id).toBe(
    "right-first",
  );
  expect(choose(scripts, choices, "author").id).toBe("down-first");
  expect(choose(scripts, choices, "solver").id).toBe("right-first");
  expect(() => choose(scripts, choices, "solver", "missing")).toThrow();
  expect(() => choose(scripts, { default: "follow" }, "solver")).toThrow();
});
it.each([4, 5, 6, 7, 8])(
  "模拟生成 %i 阶地图可独立验题，重用思路可出新题",
  async (size) => {
    const grids = new Set();
    for (let seed = 0; seed < 4; seed++) {
      const adapter = new OfflinePlayer("down-first", { size, seed, text: "" });
      const submission = await adapter.generateChallenge({
        deadline: Date.now() + 1000,
        signal: new AbortController().signal,
      });
      expect(mazeV1.validate(submission).distance).toBe((size - 1) * 3);
      grids.add(mazeV1.canonical(submission));
    }
    expect(grids.size).toBe(4);
  },
);
