import { useRef } from "react";
import AnswerBadges from "@/shared/components/AnswerBadges";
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
        <AnswerBadges fromLibrary={answer.fromLibrary} followUp={answer.followUp} edited={answer.edits?.length > 0} />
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
