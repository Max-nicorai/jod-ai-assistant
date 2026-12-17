import * as z from "zod/mini";

// Validation for the follow-up box under the answers (react-hook-form through zodResolver).
// Follow-ups can be very short ("why?"), so only an empty box is refused.
export const followUpSchema = z.object({
  question: z
    .string()
    .check(
      z.trim(),
      z.minLength(1, "Type your follow-up question."),
      z.maxLength(2000, "Please keep the question under 2,000 characters.")
    ),
});

export const FOLLOW_UP_DEFAULTS = { question: "" };
