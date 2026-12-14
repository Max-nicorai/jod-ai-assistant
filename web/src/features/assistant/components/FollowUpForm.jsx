import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowUp, Loader2, Paperclip, Square } from "lucide-react";
import { useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { PromptInput, PromptInputAction, PromptInputActions, PromptInputTextarea } from "@/components/ui/prompt-input";
import { useMediaQuery } from "@/hooks/use-media-query";
import { cn } from "@/lib/utils";
import { ATTACH } from "../constants";
import { FOLLOW_UP_DEFAULTS, followUpSchema } from "../schemas/followUpSchema";
import AttachmentChips from "./AttachmentChips";

/**
 * The chat input pinned under the conversation, for asking more about the answers
 * ("make the warm-up shorter", or "what does this poem need?" with a file attached).
 * prompt-kit PromptInput: Enter sends, Shift + Enter starts a new line. Files can be attached with
 * the paperclip or dragged onto the box; `attachments` comes from the useAttachments() hook.
 * `onSubmit(question)` returns true when it worked. The box empties straight away (the question
 * shows above the answer being written); if it fails, the question is put back so it isn't lost.
 * `onStop`: while an answer is being written, the send button becomes a Stop button that calls it.
 * On phones (upright or sideways) it's one compact row (📎 · text · send) with a short placeholder, so the answers keep the
 * screen: it starts one line tall and grows only while typing (up to about 5 lines).
 * The two buttons have their own `key`s and Stop cancels the click's default action: otherwise React
 * reuses the same <button>, which is already type="submit" again by the time the browser finishes the
 * click, and the click would send the question again (a new answer instead of stopping).
 */
// A phone upright or sideways: the same query as the "compact:" variant in index.css.
const COMPACT_SCREEN = "(max-width: 639px), (max-height: 500px)";

export default function FollowUpForm({ isLoading, onSubmit, onStop, attachments }) {
  const compact = useMediaQuery(COMPACT_SCREEN);
  const fileInput = useRef(null);
  const [dragging, setDragging] = useState(false);
  const {
    control,
    handleSubmit,
    reset,
    setValue,
    formState: { errors },
  } = useForm({ resolver: zodResolver(followUpSchema), defaultValues: FOLLOW_UP_DEFAULTS });

  const submit = handleSubmit(async ({ question }) => {
    if (isLoading || attachments.isUploading) return;
    reset(FOLLOW_UP_DEFAULTS);
    if (!(await onSubmit(question.trim()))) setValue("question", question);
  });

  // Drag a file onto the box to attach it.
  const dragProps = {
    onDragOver: (e) => {
      e.preventDefault();
      setDragging(true);
    },
    onDragLeave: () => setDragging(false),
    onDrop: (e) => {
      e.preventDefault();
      setDragging(false);
      attachments.add(e.dataTransfer.files);
    },
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-2">
      <AttachmentChips items={attachments.items} onRemove={attachments.remove} />
      <Field data-invalid={!!errors.question}>
        <FieldLabel htmlFor="follow-up" className="sr-only">
          Ask a follow-up question
        </FieldLabel>
        <Controller
          name="question"
          control={control}
          render={({ field }) => (
            <PromptInput
              value={field.value}
              onValueChange={field.onChange}
              onSubmit={submit}
              isLoading={isLoading}
              maxHeight={compact ? 120 : 240}
              className={cn(
                "rounded-2xl border-input bg-card shadow-[0_2px_5px_rgba(0,0,0,0.08)] focus-within:border-brand",
                "compact:flex compact:items-end compact:gap-1 compact:p-1.5", // small screens: one row
                dragging && "border-brand bg-brand-soft/40"
              )}
              {...dragProps}
            >
              <PromptInputTextarea
                id="follow-up"
                placeholder={
                  compact ? "Ask a follow-up…" : "Ask a follow-up question, e.g. Can you make the warm-up shorter? You can attach a file too."
                }
                aria-invalid={!!errors.question}
                className="text-base text-[#1f2937] compact:min-h-9 compact:min-w-0 compact:flex-1 compact:py-1.5"
              />
              {/* Small screens: "contents" puts Attach and Send in the same row as the text (Attach first). */}
              <PromptInputActions className="justify-between px-1 pb-1 compact:contents">
                {/* Attach: opens the file picker. The hidden input does the actual choosing. */}
                <PromptInputAction tooltip="Attach a PDF, Word, text or an image">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => fileInput.current?.click()}
                    disabled={isLoading}
                    aria-label="Attach a file"
                    className="text-[#4b5563] hover:bg-brand-soft hover:text-brand-strong compact:order-first compact:size-9 compact:shrink-0 compact:px-0"
                  >
                    <Paperclip aria-hidden="true" />
                    <span className="compact:sr-only">Attach</span>
                  </Button>
                </PromptInputAction>
                {isLoading && onStop ? (
                  <PromptInputAction key="stop" tooltip="Stop writing (Esc)">
                    <Button
                      type="button"
                      size="icon"
                      onClick={(e) => {
                        e.preventDefault(); // never submit the form (see above)
                        onStop();
                      }}
                      aria-label="Stop writing the answer"
                      className="size-9 shrink-0 rounded-full bg-[#111827] text-white hover:bg-[#374151]"
                    >
                      <Square className="size-3.5 fill-current" aria-hidden="true" />
                    </Button>
                  </PromptInputAction>
                ) : (
                  <PromptInputAction key="send" tooltip="Send (Enter)">
                    <Button
                      type="submit"
                      size="icon"
                      disabled={isLoading || attachments.isUploading}
                      aria-label="Send follow-up question"
                      className="size-9 shrink-0 rounded-full bg-brand text-white hover:bg-[#d1226b]"
                    >
                      {isLoading ? <Loader2 className="animate-spin" aria-hidden="true" /> : <ArrowUp aria-hidden="true" />}
                    </Button>
                  </PromptInputAction>
                )}
              </PromptInputActions>
            </PromptInput>
          )}
        />
        <input
          ref={fileInput}
          type="file"
          multiple
          accept={ATTACH.accept}
          className="hidden"
          aria-label="Attach files to the follow-up question"
          onChange={(e) => {
            attachments.add(e.target.files);
            e.target.value = ""; // allow choosing the same file again later
          }}
        />
        <FieldError errors={[errors.question]} />
      </Field>
    </form>
  );
}
