// Only the author adapter and the referee need this input contract.
import { z } from "zod";
import { mazeFields, movesSchema } from "./index.js";

export const submissionSchema = z.strictObject({
  ...mazeFields,
  witness: movesSchema,
});
export type Submission = z.infer<typeof submissionSchema>;
