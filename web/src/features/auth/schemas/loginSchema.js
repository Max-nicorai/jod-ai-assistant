import * as z from "zod/mini";

// Validation for the login form (react-hook-form through zodResolver). The server checks the
// credentials; this only catches empty boxes.
export const loginSchema = z.object({
  username: z.string().check(z.trim(), z.minLength(1, "Type your username."), z.maxLength(200, "That username is too long.")),
  password: z.string().check(z.minLength(1, "Type your password."), z.maxLength(200, "That password is too long.")),
});

export const LOGIN_DEFAULTS = { username: "", password: "" };
