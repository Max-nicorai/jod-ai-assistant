import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowUp, Pencil } from "lucide-react";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { PromptInput, PromptInputAction, PromptInputActions, PromptInputTextarea } from "@/components/ui/prompt-input";
import QuestionBubble from "@/shared/components/QuestionBubble";
import { editQuestionSchema } from "../schemas/editQuestionSchema";

/**
 * A question the teacher asked, as a chat bubble with an "Edit" button under it. Editing opens the
 * question in a box right there; sending asks it again, and the new answer replaces this question's
 * answer and everything after it (like editing a message in a chat).
 * - `onEdit(question)`: ask the edited question. Not passed → no Edit button (e.g. while an answer
 *   is being written, or for old answers that can't be changed). If the box is already open then, it stays
 *   open with what was typed, and "Ask again" waits until `onEdit` is back.
 * - `meta`: the small print under the bubble (class details, files), as for QuestionBubble.
 */
export default function EditableQuestion({ children, meta, onEdit }) {
  const [editing, setEditing] = useState(false);
  const {
    control,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm({ resolver: zodResolver(editQuestionSchema), defaultValues: { question: children } });

  function open() {
    reset({ question: children }); // start from the question as it is now
    setEditing(true);
  }

  const submit = handleSubmit(({ question }) => {
    if (!onEdit) return; // another answer is being written: keep the box and its text (Enter ends up here too)
    setEditing(false);
    if (question.trim() !== children.trim()) onEdit(question.trim()); // unchanged: nothing to ask again
  });

  if (!editing) {
    const edit = onEdit && (
      <button
        key="edit"
        type="button"
        onClick={open}
        className="-my-1.5 inline-flex items-center gap-1 rounded px-2 py-1.5 text-muted-foreground hover:text-brand-strong focus-visible:ring-2 focus-visible:ring-brand/30 focus-visible:outline-none"
        aria-label="Edit this question and ask again"
      >
        <Pencil className="size-3" aria-hidden="true" /> Edit
      </button>
    );
    const line = [...(Array.isArray(meta) ? meta : []), edit].filter(Boolean);
    return <QuestionBubble meta={line.length > 0 && line}>{children}</QuestionBubble>;
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      data-closes-on-esc // so Esc here doesn't also stop an answer being written
      onKeyDown={(e) => e.key === "Escape" && setEditing(false)}
      className="ml-auto w-full max-w-[85%] space-y-1.5"
    >
      <Field data-invalid={!!errors.question}>
        <FieldLabel htmlFor="edit-question" className="sr-only">
          Edit your question
        </FieldLabel>
        <Controller
          name="question"
          control={control}
          render={({ field }) => (
            <PromptInput
              value={field.value}
              onValueChange={field.onChange}
              onSubmit={submit}
              className="rounded-2xl border-brand bg-brand-soft/60 shadow-[0_2px_5px_rgba(0,0,0,0.08)]"
            >
              <PromptInputTextarea
                id="edit-question"
                autoFocus
                aria-invalid={!!errors.question}
                className="text-base text-[#1f2937]"
              />
              <PromptInputActions className="justify-end gap-2 px-1 pb-1">
                <Button type="button" variant="outline" size="sm" onClick={() => setEditing(false)}>
                  Cancel
                </Button>
                <PromptInputAction tooltip="Ask again (Enter)">
                  <Button type="submit" size="sm" disabled={!onEdit} className="bg-brand text-white hover:bg-[#d1226b]">
                    <ArrowUp aria-hidden="true" /> Ask again
                  </Button>
                </PromptInputAction>
              </PromptInputActions>
            </PromptInput>
          )}
        />
        <FieldError errors={[errors.question]} />
      </Field>
      <p className="text-right text-xs text-muted-foreground" role="status">
        {onEdit
          ? "The answer to this question, and everything after it, will be replaced."
          : "Another answer is being written. You can ask this again when it's finished."}
      </p>
    </form>
  );
}
