import { z } from "zod";

export const mazeFields = {
  type: z.literal("maze.v1"),
  grid: z
    .array(
      z
        .string()
        .min(4)
        .max(8)
        .regex(/^[SG#.]+$/),
    )
    .min(4)
    .max(8),
  maxSteps: z.number().int().min(1).max(64),
};
export const movesSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[UDLR]+$/);
export const answerSchema = z.strictObject({ moves: movesSchema });
export const publicMazeSchema = z.strictObject({
  id: z.string().min(1),
  ...mazeFields,
  rules: z.string().min(1),
});
export const sourceSchema = z.strictObject({
  capability: z.enum(["script", "http"]),
  label: z.string().regex(/^[a-z0-9-]{1,64}\.v\d+$/),
});
export type Source = z.infer<typeof sourceSchema>;
export const claimSchema = z.strictObject({
  source: sourceSchema.optional(),
  practiceOf: z.string().uuid().optional(),
});
export const cursorSchema = z.strictObject({
  after: z
    .string()
    .regex(/^\d{1,16}$/)
    .transform(Number)
    .pipe(z.int().nonnegative())
    .optional(),
});
export const emptySchema = z.strictObject({});
export const keySchema = z.string().regex(/^[A-Za-z0-9._-]{1,128}$/);

export type PublicChallenge = z.infer<typeof publicMazeSchema>;
export type Answer = z.infer<typeof answerSchema>;
export type Point = { x: number; y: number };
export type Failure = Point & {
  step: number;
  reason:
    "STEP_LIMIT" | "WALL" | "OUT_OF_BOUNDS" | "EARLY_GOAL" | "NOT_AT_GOAL";
};
export type KeyStep = Point & {
  step: number;
  required: number;
  remaining: number;
};
export type Verdict = {
  outcome: "solved" | "wrong";
  replay: Point[];
  failure?: Failure;
  key?: KeyStep;
};
export type Result = Verdict | { outcome: "timeout" | "abandoned" | "invalid" };
export type Attempt = {
  attemptId: string;
  challenge: PublicChallenge;
  deadline: number;
};
export type Report = {
  seq: number;
  role: "author" | "solver";
  attemptId: string;
  challengeId: string;
  type: PublicChallenge["type"];
  mode: "first" | "practice";
  player: string;
  capability: Source["capability"];
  authorCapability: Source["capability"];
  claimedAt: number;
  submittedAt: number | null;
  settledAt: number;
  deadline: number;
  outcome: Result["outcome"];
  firstMove?: string;
  failure?: Failure;
  key?: KeyStep;
  replay?: Point[];
};
export type ReportPage = { reports: Report[]; nextCursor: number };

export class ArenaError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
