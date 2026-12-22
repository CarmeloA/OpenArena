import type { ZodType } from "zod";
import {
  ArenaError,
  type Answer,
  type PublicChallenge,
  type Verdict,
} from "@openarena/protocol";
import type { Submission } from "@openarena/protocol/author";
import { mazeV1 } from "./maze.js";

export { mazeV1 };
export type Limits = { minDistance: number; slack: number };

export interface ChallengeModule {
  type: PublicChallenge["type"];
  version: number;
  inputSchema: ZodType<Submission>;
  publicSchema: ZodType<PublicChallenge>;
  answerSchema: ZodType<Answer>;
  proof(puzzle: Submission): object;
  firstMove(answer: Answer): string;
  validate(
    input: unknown,
    limits?: Limits,
  ): { submission: Submission; distance: number };
  project(id: string, puzzle: Submission): PublicChallenge;
  canonical(puzzle: Submission): string;
  judge(view: PublicChallenge, answer: unknown): Verdict;
  events(verdict: Verdict): { kind: string; step: number }[];
  examples: {
    positive: Submission;
    alternate: Submission;
    negative: Submission;
  };
}

// Only reviewed, version-pinned rules can be resolved. Never import user input.
const registry = new Map<string, ChallengeModule>([[mazeV1.type, mazeV1]]);
export function rulesFor(type: unknown): ChallengeModule {
  const rules = typeof type === "string" && registry.get(type);
  if (!rules) throw new ArenaError("UNSUPPORTED_TYPE", "不支持的题型或版本");
  return rules;
}
