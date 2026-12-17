import * as z from "zod/mini";

// Validation for "Change this part" (what should change in the selected part of an answer).
// Must match the server's limit (server/src/revise.js MAX_INSTRUCTION_CHARS).
export const changePartSchema = z.object({
  instruction: z
    .string()
    .check(
      z.trim(),
      z.minLength(2, "Say how this part should change."),
      z.maxLength(500, "Please keep it under 500 characters.")
    ),
});

export const CHANGE_PART_DEFAULTS = { instruction: "" };

// One-click changes offered in the box.
export const QUICK_CHANGES = ["Make it shorter", "Simpler words", "For younger children", "More detail", "Add a game"];
