import { z } from "zod";

// Validation for the login form (react-hook-form through zodResolver). The server checks the
// credentials; this only catches empty boxes.
export const loginSchema = z.object({
  username: z.string().trim().min(1, "Type your username.").max(200, "That username is too long."),
  password: z.string().min(1, "Type your password.").max(200, "That password is too long."),
});

export const LOGIN_DEFAULTS = { username: "", password: "" };
