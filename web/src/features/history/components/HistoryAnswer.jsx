import { BookMarked, PencilLine, Sparkles } from "lucide-react";
import { useRef } from "react";
import { Badge } from "@/components/ui/badge";
import AnswerSources from "@/shared/components/AnswerSources";
import CopyAnswerButton from "@/shared/components/CopyAnswerButton";
import DownloadPdfButton from "@/shared/components/DownloadPdfButton";
import Markdown from "@/shared/components/Markdown";
import { formatWhen } from "../format";

/** One answer the teacher was shown (read-only: no AI call, no feedback). If the teacher changed part
 *  of it ("select a part → change it"), this is the changed version, marked "Edited". */
export default function HistoryAnswer({ answer, label, threadId }) {
  const bodyRef = useRef(null);
  if (answer.offTopic) {
    return (
      <article className="rounded-lg border bg-card p-5 text-sm text-muted-foreground shadow-[0_2px_5px_rgba(0,0,0,0.08)]">
        {answer.answer}
      </article>
    );
  }

  return (
    <article className="rounded-lg border bg-card p-5 shadow-[0_2px_5px_rgba(0,0,0,0.08)] sm:p-6">
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        {label && <span className="text-sm font-medium text-[#1f2937]">{label}</span>}
        {/* Follow-up answers get no badge: their question bubble right above already says what they are. */}
        {!answer.followUp && (
          <Badge
            variant="secondary"
            className={answer.fromLibrary ? "gap-1 bg-brand-soft font-normal text-brand-strong" : "gap-1 font-normal text-[#4b5563]"}
          >
            {answer.fromLibrary ? (
              <>
                <BookMarked aria-hidden="true" /> From the JOD answer library
              </>
            ) : (
              <>
                <Sparkles aria-hidden="true" /> New answer
              </>
            )}
          </Badge>
        )}
        {answer.edits?.length > 0 && (
          <Badge variant="secondary" className="gap-1 font-normal text-[#4b5563]" title="Part of this answer was changed on the Ask page">
            <PencilLine aria-hidden="true" /> Edited
          </Badge>
        )}
        <span className="text-xs text-muted-foreground">{formatWhen(answer.createdAt)}</span>
        <span className="ml-auto -my-1 flex items-center">
          <CopyAnswerButton contentRef={bodyRef} sources={answer.sources} />
          <DownloadPdfButton threadId={threadId} answerId={answer.id} />
        </span>
      </div>

      <div ref={bodyRef}>
        <Markdown>{answer.answer}</Markdown>
      </div>
      <AnswerSources sources={answer.sources} />
    </article>
  );
}
