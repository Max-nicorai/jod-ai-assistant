import { Check } from "lucide-react";
import { Loader } from "@/components/ui/loader";
import { cn } from "@/lib/utils";

/**
 * The checklist shown while an answer is being prepared, before its first words arrive:
 *   ✓ Checking the JOD answer library
 *   ✓ Searching JOD's books
 *   ✓ Found 5 excerpts in Drama Structures and Drama Games
 *   ◌ Planning your lesson…            (the current step shimmers)
 * `steps` = [{ key, label }] in the order the server sent them (see server/src/sse.js); the last one is
 * the step happening now. Before the first step arrives, `fallback` is shown as the current step.
 */
export default function AnswerProgress({ steps = [], fallback = "Getting started…", className }) {
  const shown = steps.length > 0 ? steps : [{ key: "start", label: fallback }];
  const current = shown.length - 1;

  return (
    <ol role="status" aria-live="polite" aria-label="Progress" className={cn("space-y-2.5", className)}>
      {shown.map((step, index) => (
        <li
          key={`${step.key}-${index}`}
          className="flex items-center gap-2.5 text-sm duration-300 animate-in fade-in slide-in-from-bottom-1"
        >
          {index < current ? (
            <>
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand-strong">
                <Check className="size-3" aria-hidden="true" />
              </span>
              <span className="text-muted-foreground">{step.label}</span>
            </>
          ) : (
            <>
              <span className="flex size-5 shrink-0 items-center justify-center" aria-hidden="true">
                <span className="size-2 animate-pulse rounded-full bg-brand" />
              </span>
              <Loader variant="text-shimmer" size="md" text={`${step.label}…`} />
            </>
          )}
        </li>
      ))}
    </ol>
  );
}
