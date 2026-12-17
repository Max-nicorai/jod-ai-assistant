import * as z from "zod/mini";

// Validation for editing a question that was already asked ("edit and ask again").
// Same limits as the follow-up box: only an empty question is refused.
export const editQuestionSchema = z.object({
  question: z
    .string()
    .check(
      z.trim(),
      z.minLength(1, "Type your question."),
      z.maxLength(2000, "Please keep the question under 2,000 characters.")
    ),
});
