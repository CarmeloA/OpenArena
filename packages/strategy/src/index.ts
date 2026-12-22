import { z } from "zod";
import {
  ArenaError,
  type Report,
  type PublicChallenge,
} from "@openarena/protocol";

export const roleSchema = z.enum(["author", "solver"]);
export type Role = z.infer<typeof roleSchema>;
export const hardSchema = z.strictObject({
  size: z.int().min(4).max(8).optional(),
  first: z.enum(["U", "D", "L", "R"]).optional(),
  noRepeat: z.boolean().optional(),
});
export const instructionSchema = z.strictObject({
  text: z.string().trim().max(400),
  level: z.enum(["prefer", "suggest"]),
  hard: hardSchema,
});
export type Instruction = z.infer<typeof instructionSchema>;
export const emptyInstruction = (): Instruction => ({
  text: "",
  level: "prefer",
  hard: {},
});
export const strategySchema = z.strictObject({
  common: instructionSchema,
  author: instructionSchema,
  solver: instructionSchema,
});
export type Strategy = z.infer<typeof strategySchema>;
export const defaultStrategy = (): Strategy => ({
  common: emptyInstruction(),
  author: { ...emptyInstruction(), text: "让最近的路线看似可走" },
  solver: { ...emptyInstruction(), text: "先检查通往终点的最后一个入口" },
});
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
export const profileSchema = z.strictObject({
  name: z.string().trim().min(1).max(36),
  model: z.string().trim().min(1).max(128),
  endpoint: z.string().url().max(512),
  keyRef: z.union([
    z.literal(""),
    z.string().regex(/^OPENARENA_[A-Z0-9_]{1,60}_KEY$/),
  ]),
  timeout: z.int().min(1).max(45),
  calls: z.int().min(1).max(2),
});
export type ProfileInput = z.infer<typeof profileSchema>;
export type Profile = ProfileInput & {
  id: string;
  version: number;
  kind: "script" | "http";
};
export const scripts: Profile[] = ["down-first", "right-first"].map(
  (model, i) => ({
    id: model,
    name: i ? "直觉派" : "探路者",
    version: 1,
    kind: "script",
    model,
    endpoint: "",
    keyRef: "",
    timeout: 45,
    calls: 2,
  }),
);
export const choicesSchema = z.strictObject({
  default: id,
  author: id.optional(),
  solver: id.optional(),
});
export type Choices = z.infer<typeof choicesSchema>;
export const startSchema = z.strictObject({
  role: roleSchema,
  profileId: id.optional(),
  profileVersion: z.int().positive().optional(),
  practiceOf: z.string().uuid().optional(),
  note: instructionSchema,
  manual: z.boolean(),
  consent: z.boolean(),
});
export type Start = z.infer<typeof startSchema>;
export function choose(
  profiles: Profile[],
  choices: Choices,
  role: Role,
  explicit?: string,
) {
  const selected = explicit ?? choices[role] ?? choices.default;
  const profile = profiles.find((p) => p.id === selected);
  if (!profile)
    throw new ArenaError(
      "UNAVAILABLE",
      "宿主未提供独立会话，请明确选择可用选手",
    );
  return profile;
}
export type Layer = Instruction & {
  source: "common" | Role | "turn" | "supplement";
  version: number;
};
export function merge(
  role: Role,
  strategy: Strategy,
  version: number,
  note: Instruction,
  extra?: string,
) {
  const layers: Layer[] = [
    { ...strategy.common, source: "common", version },
    { ...strategy[role], source: role, version },
    { ...note, source: "turn", version: 1 },
  ];
  if (extra)
    layers.push({
      ...emptyInstruction(),
      text: extra,
      source: "supplement",
      version: 1,
    });
  const hard: Instruction["hard"] = {};
  for (const line of layers) {
    const data = line.hard;
    if (role === "author" && data.size) {
      if (hard.size && data.size !== hard.size)
        throw new ArenaError("CONFLICT", "强制地图尺寸冲突，请先调整策略");
      hard.size = data.size;
    }
    if (role === "solver") {
      if (data.first && hard.first && hard.first !== data.first)
        throw new ArenaError("CONFLICT", "强制首步方向冲突，请先调整策略");
      if (data.first) hard.first = data.first;
      if (data.noRepeat) hard.noRepeat = true;
    }
  }
  return { layers, hard };
}
export type Guide = ReturnType<typeof merge>;
export function instructionText({ layers, hard }: Guide) {
  return JSON.stringify({
    constraints: hard,
    guidance: layers
      .filter((l) => l.text)
      .map((l) => ({
        source: l.source,
        level: l.level,
        text: l.text,
        version: l.version,
      })),
  });
}
export function checkMap(grid: string[], { hard }: Guide) {
  if (
    hard.size &&
    (grid.length !== hard.size || grid.some((s) => s.length !== hard.size))
  )
    throw new ArenaError(
      "CONSTRAINT",
      `强制尺寸为 ${hard.size}×${hard.size}，已拒绝本次地图`,
    );
}
export function checkRoute(
  view: PublicChallenge,
  moves: string,
  { hard }: Guide,
) {
  let y = view.grid.findIndex((row) => row.includes("S")),
    x = view.grid[y]!.indexOf("S");
  if (hard.first && moves[0] !== hard.first)
    throw new ArenaError(
      "CONSTRAINT",
      `第 1 步违反强制首步 ${hard.first}，未交卷`,
    );
  if (!hard.noRepeat) return;
  const visited = new Set([x + "," + y]);
  for (const [i, m] of [...moves].entries()) {
    x += Number(m === "R") - Number(m === "L");
    y += Number(m === "D") - Number(m === "U");
    const cell = view.grid[y]?.[x];
    if (!cell || cell === "#" || cell === "G" || i >= view.maxSteps) break;
    const point = x + "," + y;
    if (visited.has(point))
      throw new ArenaError(
        "CONSTRAINT",
        `第 ${i + 1} 步重复经过 (${point})，未交卷`,
      );
    visited.add(point);
  }
}
export type Snapshot = {
  role: Role;
  profile: Profile;
  strategyVersion: number;
  guide: Guide;
  practiceOf?: string;
  manual: boolean;
};
export type Phase =
  | "probing"
  | "generating"
  | "validating"
  | "published"
  | "claimed"
  | "waiting"
  | "solving"
  | "queued"
  | "submitted"
  | "settled"
  | "failed"
  | "cancelled";
export type Job = {
  id: string;
  phase: Phase;
  started: number;
  updated: number;
  snapshot: Snapshot;
  attemptId?: string;
  challenge?: PublicChallenge;
  deadline?: number;
  error?: string;
  code?: string;
};
export type Entry = Report & { read: boolean };
export type State = {
  room?: {
    name: string;
    id: string;
    online: boolean;
    queued: number;
    cursor: number;
    issue: string;
  };
  identity: string;
  profiles: Profile[];
  choices: Choices;
  strategy: Strategy;
  version: number;
  jobs: Job[];
  reports: Entry[];
  busy: boolean;
  cursor: number;
};
