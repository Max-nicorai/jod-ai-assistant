import { Toaster } from "@/components/ui/sonner";

// The generated shadcn Toaster, always light like the JOD web app (it has no dark mode).
// Passing theme works without editing components/ui/sonner.jsx because it spreads {...props} last.
export default function AppToaster() {
  return <Toaster theme="light" position="bottom-center" />;
}
