import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

export default function SectionLoader({ className, label = "Loading…" }) {
  return (
    <div className={cn("flex min-h-40 items-center justify-center", className)} role="status" aria-live="polite">
      <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </div>
  );
}
