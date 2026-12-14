import { z } from "zod";
import { ANY } from "../constants";

// Optional whole number in a range, kept as a string (that's what inputs give us).
const optionalWholeNumber = (min, max, label) =>
  z
    .string()
    .trim()
    .refine(
      (value) => value === "" || (/^\d+$/.test(value) && Number(value) >= min && Number(value) <= max),
      `${label}: enter a number from ${min} to ${max}`
    );

// Validation rules for the question form (used by react-hook-form through zodResolver).
export const questionSchema = z.object({
  question: z
    .string()
    .trim()
    .min(5, "Please describe what you need (at least 5 characters).")
    .max(2000, "Please keep the question under 2,000 characters."),
  age: z.string(),
  classSize: optionalWholeNumber(1, 200, "Class size"),
  minutes: optionalWholeNumber(5, 300, "Minutes"),
  goal: z.string(),
});

export const QUESTION_DEFAULTS = { question: "", age: ANY, classSize: "", minutes: "", goal: ANY };

/** Form values → the body the server's /api/ask expects ("any" becomes empty). */
export function toAskRequest(values) {
  return {
    question: values.question.trim(),
    age: values.age === ANY ? "" : values.age,
    classSize: values.classSize.trim(),
    minutes: values.minutes.trim(),
    goal: values.goal === ANY ? "" : values.goal,
  };
}
