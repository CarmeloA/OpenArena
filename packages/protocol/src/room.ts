import { z } from "zod";
import {
  publicMazeSchema,
  type Attempt,
  type ReportPage,
  type Result,
} from "./index.js";

export function isPrivateHost(value: string) {
  if (!z.ipv4().safeParse(value).success) return false;
  const [a, b] = value.split(".").map(Number);
  return (
    value === "127.0.0.1" ||
    a === 10 ||
    (a === 192 && b === 168) ||
    (a === 172 && Number(b) >= 16 && Number(b) <= 31)
  );
}
export const secretSchema = z.string().regex(/^[a-zA-Z0-9_-]{43}$/);
export const roomSchema = z.strictObject({
  id: z.string().uuid(),
  name: z.string().regex(/^[a-zA-Z0-9_-]{1,32}$/),
  host: z.string().refine(isPrivateHost),
  port: z.int().min(1024).max(65535),
  cert: z
    .string()
    .max(8192)
    .regex(
      /^-----BEGIN CERTIFICATE-----[a-zA-Z0-9+/=\r\n]+-----END CERTIFICATE-----\s*$/,
    ),
});
export type Room = z.infer<typeof roomSchema>;
export const seatSchema = z.enum(["A", "B"]);
export const inviteSchema = z.strictObject({
  room: roomSchema,
  seat: seatSchema,
  token: secretSchema,
  expires: z.int(),
});
export type Invitation = z.infer<typeof inviteSchema>;
export const connectionSchema = z.strictObject({
  room: roomSchema,
  seat: seatSchema,
  session: secretSchema,
});
export type Connection = z.infer<typeof connectionSchema>;
export const exchangeSchema = z.strictObject({
  roomId: z.string().uuid(),
  token: secretSchema,
  session: secretSchema,
});
export const membershipSchema = z.strictObject({
  roomId: z.string().uuid(),
  seat: seatSchema,
});

const point = z.strictObject({ x: z.int(), y: z.int() });
const details = {
  failure: point
    .extend({
      step: z.int(),
      reason: z.enum([
        "STEP_LIMIT",
        "WALL",
        "OUT_OF_BOUNDS",
        "EARLY_GOAL",
        "NOT_AT_GOAL",
      ]),
    })
    .optional(),
  key: point
    .extend({ step: z.int(), required: z.int(), remaining: z.int() })
    .optional(),
};
const other = z.enum(["timeout", "abandoned", "invalid"]);
const decisions = z.enum(["solved", "wrong"]);
const replay = z.array(point).max(65);
const capability = z.enum(["script", "http"]);
const uuid = z.string().uuid();
export const publishReply = z.strictObject({ id: uuid });
export const attemptReply = z.strictObject({
  attemptId: uuid,
  challenge: publicMazeSchema,
  deadline: z.int(),
});
export const resultReply = z.union([
  z.strictObject({ outcome: decisions, replay, ...details }),
  z.strictObject({ outcome: other }),
]);
export const reportsReply = z.strictObject({
  reports: z
    .array(
      z
        .strictObject({
          seq: z.int().positive(),
          role: z.enum(["author", "solver"]),
          attemptId: uuid,
          challengeId: uuid,
          type: z.literal("maze.v1"),
          mode: z.enum(["first", "practice"]),
          player: z.string().max(120),
          capability,
          authorCapability: capability,
          claimedAt: z.int(),
          submittedAt: z.int().nullable(),
          settledAt: z.int(),
          deadline: z.int(),
          outcome: z.union([decisions, other]),
          firstMove: z.enum(["U", "D", "L", "R"]).optional(),
          replay: replay.optional(),
          ...details,
        })
        .refine((r) => r.role === "solver" || r.replay === undefined),
    )
    .max(100),
  nextCursor: z.int().nonnegative(),
});
export function parseAttempt(data: unknown): Attempt {
  return attemptReply.parse(data);
}
// HTTP JSON cannot contain explicit undefined for optional properties.
export function parseResult(data: unknown): Result {
  return resultReply.parse(data) as Result;
}
export function parseReports(data: unknown): ReportPage {
  return reportsReply.parse(data) as ReportPage;
}
