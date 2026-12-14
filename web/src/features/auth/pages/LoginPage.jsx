import { zodResolver } from "@hookform/resolvers/zod";
import { Eye, EyeOff, Loader2, LogIn } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { getApiErrorMessage } from "@/utils/getApiErrorMessage";
import { getSafeRedirect } from "@/utils/getSafeRedirect";
import { useLoginMutation } from "../authApi";
import { LOGIN_DEFAULTS, loginSchema } from "../schemas/loginSchema";

/**
 * The login page (outside the app shell: no sidebar or top bar). After logging in, the teacher goes
 * on to the page they wanted (?redirect=, checked by getSafeRedirect) or the Ask page.
 */
export default function LoginPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [login, { isLoading, error, reset: clearError }] = useLoginMutation();
  const [showPassword, setShowPassword] = useState(false);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm({ resolver: zodResolver(loginSchema), defaultValues: LOGIN_DEFAULTS });

  const onSubmit = handleSubmit(async ({ username, password }) => {
    try {
      await login({ username: username.trim(), password }).unwrap();
      navigate(getSafeRedirect(params.get("redirect")), { replace: true });
    } catch {
      // shown under the form (`error`)
    }
  });

  return (
    <main className="flex min-h-svh items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-sm rounded-lg border bg-card p-7 shadow-[0_2px_5px_rgba(0,0,0,0.08)] sm:p-8">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <img src="/jod_logo.png" width={64} height={64} alt="" />
          <h1 className="text-2xl">Welcome to Joy of Drama</h1>
          <p className="text-sm text-muted-foreground">Log in to the AI Teaching Assistant</p>
        </div>

        <form onSubmit={onSubmit} noValidate onChange={() => error && clearError()}>
          <FieldGroup className="gap-4">
            <Field data-invalid={!!errors.username}>
              <FieldLabel htmlFor="username">Username</FieldLabel>
              <Input
                id="username"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                autoFocus
                aria-invalid={!!errors.username}
                {...register("username")}
              />
              <FieldError errors={[errors.username]} />
            </Field>

            <Field data-invalid={!!errors.password}>
              <FieldLabel htmlFor="password">Password</FieldLabel>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  aria-invalid={!!errors.password}
                  className="pr-10"
                  {...register("password")}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-md text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/30 focus-visible:outline-none"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                >
                  {showPassword ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
                </button>
              </div>
              <FieldError errors={[errors.password]} />
            </Field>

            {error && (
              <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {getApiErrorMessage(error, "Couldn't log in. Please try again.")}
              </p>
            )}

            <Button type="submit" disabled={isLoading} className="w-full bg-brand text-white hover:bg-[#d1226b]">
              {isLoading ? <Loader2 className="animate-spin" aria-hidden="true" /> : <LogIn aria-hidden="true" />}
              {isLoading ? "Logging in…" : "Log in"}
            </Button>
          </FieldGroup>
        </form>
      </div>
    </main>
  );
}
