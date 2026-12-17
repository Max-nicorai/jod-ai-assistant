import { BookMarked, PencilLine, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";

const GREY = "gap-1 font-normal text-[#4b5563]";

/**
 * The small labels above an answer: where it came from, and "Edited" once part of it was changed.
 * - `newLabel` / `newIcon`: what to call an answer that isn't from the library (the Ask page says more).
 * - Follow-up answers only get "Edited": their question bubble right above already says what they are.
 */
export default function AnswerBadges({ fromLibrary, followUp, edited, newLabel = "New answer", newIcon: NewIcon = Sparkles }) {
  return (
    <>
      {!followUp &&
        (fromLibrary ? (
          <Badge variant="secondary" className="gap-1 bg-brand-soft font-normal text-brand-strong">
            <BookMarked aria-hidden="true" /> From the JOD answer library
          </Badge>
        ) : (
          <Badge variant="secondary" className={GREY}>
            <NewIcon aria-hidden="true" /> {newLabel}
          </Badge>
        ))}
      {edited && (
        <Badge variant="secondary" className={GREY} title="Part of this answer was changed on the Ask page">
          <PencilLine aria-hidden="true" /> Edited
        </Badge>
      )}
    </>
  );
}
