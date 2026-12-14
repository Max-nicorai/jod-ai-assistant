import { BookMarked, Paperclip, PencilLine, RefreshCw, Sparkles, Undo2 } from "lucide-react";
import { useEffect, useRef } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Loader } from "@/components/ui/loader";
import { Message, MessageAction, MessageActions, MessageAvatar } from "@/components/ui/message";
import AnswerSources from "@/shared/components/AnswerSources";
import CopyAnswerButton from "@/shared/components/CopyAnswerButton";
import DownloadPdfButton from "@/shared/components/DownloadPdfButton";
import Markdown from "@/shared/components/Markdown";
import { markBlocks, usePartSelection } from "../hooks/use-part-selection";
import AnswerProgress from "./AnswerProgress";
import ChangePartPopover from "./ChangePartPopover";

const CARD = "relative min-w-0 flex-1 rounded-lg border bg-card p-5 shadow-[0_2px_5px_rgba(0,0,0,0.08)] sm:p-6";

function Badges({ answer }) {
  const edited = answer.editCount > 0 && (
    <Badge variant="secondary" className="gap-1 font-normal text-[#4b5563]">
      <PencilLine aria-hidden="true" /> Edited
    </Badge>
  );
  if (answer.fromLibrary) {
    return (
      <>
        <Badge variant="secondary" className="gap-1 bg-brand-soft font-normal text-brand-strong">
          <BookMarked aria-hidden="true" /> From the JOD answer library
        </Badge>
        {edited}
      </>
    );
  }
  // Follow-up answers get no label: their question bubble right above already says what they are.
  if (answer.followUp) return edited || null;
  const [Icon, label] =
    answer.files?.length > 0 ? [Paperclip, "New answer based on your file"] : [Sparkles, "New answer, saved to the library"];
  return (
    <>
      <Badge variant="secondary" className="gap-1 font-normal text-[#4b5563]">
        <Icon aria-hidden="true" /> {label}
      </Badge>
      {edited}
    </>
  );
}

/**
 * One AI turn in the chat (prompt-kit Message): the JOD logo, the answer card, and its actions.
 * - `writing`: the answer is still arriving (streamed). With no text yet it shows the progress
 *   checklist (`steps`, see AnswerProgress; `loadingLabel` until the first step arrives); then the
 *   text grows in place. Sources and actions appear once it's finished.
 * - `onAnother`: shows "Another idea" (only passed to the newest answer).
 * - `onChangePart(part, instruction)`: lets the teacher select part of the answer and change it
 *   (passed when that's possible right now). `part` = { start, end } in the answer's Markdown.
 * - `revising`: { start, end, text, step } while a selected part is being rewritten (shown live, in place;
 *   `step` = the current progress step from the server).
 * - `changed`: { start, end } of a part that just changed (it glows briefly).
 * - `onUndo`: shows "Undo change" (after a change).
 * - "Copy" shows on every finished answer that isn't off-topic; "Download PDF" on every saved one.
 * - `tip`: show the one-line hint about selecting a part (on the newest answer only).
 */
export default function AnswerCard({
  answer,
  onAnother,
  busy = false,
  writing = false,
  steps = [],
  loadingLabel,
  onChangePart,
  revising = null,
  changed = null,
  onUndo,
  tip = false,
}) {
  const bodyRef = useRef(null);
  const { part, lock, clear } = usePartSelection(bodyRef, Boolean(onChangePart) && !busy);

  // While a part is being rewritten, show the answer with the new text in its place.
  const text = revising ? answer.answer.slice(0, revising.start) + revising.text + answer.answer.slice(revising.end) : answer.answer;
  const glow = revising ? { start: revising.start, end: revising.start + revising.text.length } : changed;
  useEffect(() => (glow ? markBlocks(bodyRef.current, glow.start, glow.end, "data-changed") : undefined), [glow?.start, glow?.end, text]); // eslint-disable-line react-hooks/exhaustive-deps

  let body;
  if (writing && !answer.answer) {
    body = (
      <div className={CARD}>
        <AnswerProgress steps={steps} fallback={loadingLabel || "Planning your lesson"} />
      </div>
    );
  } else if (writing) {
    body = (
      <article aria-busy="true" className={CARD}>
        <div className="mb-4 flex items-center gap-2 text-xs text-muted-foreground">
          <Loader variant="typing" size="sm" /> Writing…
        </div>
        <Markdown>{answer.answer}</Markdown>
      </article>
    );
  } else if (answer.offTopic) {
    body = <article className={`${CARD} text-sm text-muted-foreground`}>{answer.answer}</article>;
  } else {
    body = (
      <article className={CARD} aria-busy={revising ? "true" : undefined}>
        {/* empty:hidden: a follow-up answer has no badge, so no empty gap either. */}
        <div className="mb-4 flex flex-wrap items-center gap-2 empty:hidden">
          <Badges answer={answer} />
          {revising && (
            <span className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
              <Loader variant="typing" size="sm" /> {revising.step?.label ?? "Changing the highlighted part"}…
            </span>
          )}
        </div>
        {answer.files?.length > 0 && (
          <p className="mb-4 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <span>Your files:</span>
            {answer.files.map((f) => (
              <span key={f.id} className="rounded bg-brand-soft px-2 py-0.5 font-medium text-brand-strong">
                {f.name}
              </span>
            ))}
          </p>
        )}
        <div ref={bodyRef} className="relative">
          <Markdown annotate>{text}</Markdown>
          {part && onChangePart && !busy && (
            <ChangePartPopover
              top={part.top}
              onOpen={lock}
              onCancel={clear}
              onSubmit={(instruction) => {
                const { start, end } = part;
                clear();
                onChangePart({ start, end }, instruction);
              }}
            />
          )}
        </div>
        <AnswerSources sources={answer.sources} />
      </article>
    );
  }

  const canCopy = !answer.offTopic;
  const canDownload = canCopy && Boolean(answer.threadId && answer.answerId);
  const showActions = !writing && !revising && (canCopy || onAnother || onUndo);
  return (
    <Message className="items-start">
      <MessageAvatar src="/jod_logo.png" alt="" fallback="JOD" className="mt-1 hidden bg-card sm:flex" />
      <div className="min-w-0 flex-1 space-y-2">
        {body}
        {tip && onChangePart && !busy && !writing && !revising && !part && (
          <p className="text-xs text-muted-foreground">Tip: select any part of the answer to change just that part.</p>
        )}
        {showActions && (
          <MessageActions className="justify-end">
            {canCopy && (
              <MessageAction tooltip="Copy the answer, ready to paste into Word, Google Docs or WhatsApp">
                <CopyAnswerButton contentRef={bodyRef} sources={answer.sources} />
              </MessageAction>
            )}
            {canDownload && (
              <MessageAction tooltip="A printable copy of this answer, with its sources">
                <DownloadPdfButton threadId={answer.threadId} answerId={answer.answerId} />
              </MessageAction>
            )}
            {onUndo && (
              <MessageAction tooltip="Put back the part as it was before the last change">
                <Button variant="ghost" size="sm" onClick={onUndo} disabled={busy} className="text-[#4b5563]">
                  <Undo2 aria-hidden="true" /> Undo change
                </Button>
              </MessageAction>
            )}
            {onAnother && (
              <MessageAction tooltip="A clearly different activity for the same request">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onAnother}
                  disabled={busy}
                  className="border-brand text-brand hover:bg-brand-soft hover:text-brand-strong"
                >
                  <RefreshCw aria-hidden="true" /> Another idea
                </Button>
              </MessageAction>
            )}
          </MessageActions>
        )}
      </div>
    </Message>
  );
}
