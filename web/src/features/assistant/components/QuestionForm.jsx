import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowUp, Loader2, Paperclip } from "lucide-react";
import { useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PromptInput, PromptInputAction, PromptInputActions, PromptInputTextarea } from "@/components/ui/prompt-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { ANY, ATTACH, EXAMPLE_QUESTIONS, GOALS } from "../constants";
import { QUESTION_DEFAULTS, questionSchema } from "../schemas/questionSchema";
import AttachmentChips from "./AttachmentChips";

/**
 * The first question: the prompt-kit PromptInput (Enter sends, Shift + Enter starts a new line),
 * file attachments, optional class details and example questions.
 * Calls onSubmit(values) when valid. `attachments` comes from the useAttachments() hook.
 * `initialValues`: what to show again after a question failed, so the teacher doesn't retype it.
 */
export default function QuestionForm({ levels = [], isLoading, onSubmit, attachments, initialValues }) {
  const fileInput = useRef(null);
  const [dragging, setDragging] = useState(false);
  const {
    register,
    control,
    handleSubmit,
    setValue,
    formState: { errors },
  } = useForm({ resolver: zodResolver(questionSchema), defaultValues: initialValues ?? QUESTION_DEFAULTS });

  const submit = handleSubmit((values) => {
    if (!isLoading && !attachments.isUploading) onSubmit(values);
  });

  const applyExample = (text) => {
    setValue("question", text, { shouldValidate: true });
    document.getElementById("question")?.focus(); // PromptInput keeps its own ref on the textarea
  };

  // Drag a file onto the question box to attach it.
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
    <form onSubmit={submit} noValidate className="space-y-4">
      <Field data-invalid={!!errors.question}>
        <FieldLabel htmlFor="question" className="sr-only">
          Your question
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
              maxHeight={320}
              className={cn(
                "rounded-2xl border-input bg-card p-3 shadow-[0_2px_5px_rgba(0,0,0,0.08)] focus-within:border-brand",
                dragging && "border-brand bg-brand-soft/40"
              )}
              {...dragProps}
            >
              <PromptInputTextarea
                id="question"
                placeholder="e.g. A 30-minute facial expression session for 25 eight-year-olds, or attach a poem and ask for a lesson on it"
                aria-invalid={!!errors.question}
                className="min-h-20 text-base text-[#1f2937]"
              />
              <PromptInputActions className="justify-between pt-2">
                {/* Attach: opens the file picker. The hidden input does the actual choosing. */}
                <PromptInputAction tooltip="PDF, Word, text or an image">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => fileInput.current?.click()}
                    className="h-9 px-3 text-[#4b5563] hover:bg-brand-soft hover:text-brand-strong"
                  >
                    <Paperclip aria-hidden="true" />
                    Attach
                  </Button>
                </PromptInputAction>
                <PromptInputAction tooltip="Send (Enter)">
                  {/* JOD primary button: pink #db2777, darker on hover (jod-web PrimaryButton.css). */}
                  <Button
                    type="submit"
                    disabled={isLoading || attachments.isUploading}
                    className="h-9 rounded-full bg-brand px-4 text-white hover:bg-[#d1226b]"
                  >
                    {isLoading ? <Loader2 className="animate-spin" aria-hidden="true" /> : <ArrowUp aria-hidden="true" />}
                    Ask
                  </Button>
                </PromptInputAction>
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
          onChange={(e) => {
            attachments.add(e.target.files);
            e.target.value = ""; // allow choosing the same file again later
          }}
        />
        <FieldError errors={[errors.question]} />
      </Field>

      <AttachmentChips items={attachments.items} onRemove={attachments.remove} />
      {attachments.items.length === 0 && (
        <p className="-mt-2 text-xs text-muted-foreground">
          Attach up to {ATTACH.maxFiles} files: PDFs up to {ATTACH.maxPdfBytes / 1024 / 1024} MB and {ATTACH.maxPdfPages}{" "}
          pages, or Word, text and images up to {ATTACH.maxOtherBytes / 1024 / 1024} MB. You can also drag them onto the box.
        </p>
      )}

      {/* Optional class details (FR2): the answer adapts to these. */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Field>
          <FieldLabel htmlFor="age" className="text-xs text-muted-foreground">Level</FieldLabel>
          <Controller
            name="age"
            control={control}
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger id="age" className="w-full bg-card">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY}>Any level</SelectItem>
                  {levels.map((level) => (
                    <SelectItem key={level.id} value={level.id}>{level.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        </Field>

        <Field data-invalid={!!errors.classSize}>
          <FieldLabel htmlFor="classSize" className="text-xs text-muted-foreground">Students</FieldLabel>
          <Input id="classSize" className="bg-card" inputMode="numeric" placeholder="e.g. 25" aria-invalid={!!errors.classSize} {...register("classSize")} />
        </Field>

        <Field data-invalid={!!errors.minutes}>
          <FieldLabel htmlFor="minutes" className="text-xs text-muted-foreground">Minutes</FieldLabel>
          <Input id="minutes" className="bg-card" inputMode="numeric" placeholder="e.g. 40" aria-invalid={!!errors.minutes} {...register("minutes")} />
        </Field>

        <Field>
          <FieldLabel htmlFor="goal" className="text-xs text-muted-foreground">Goal</FieldLabel>
          <Controller
            name="goal"
            control={control}
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger id="goal" className="w-full bg-card">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY}>Any goal</SelectItem>
                  {GOALS.map((goal) => (
                    <SelectItem key={goal} value={goal}>{goal}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        </Field>
      </div>
      <FieldError errors={[errors.classSize, errors.minutes]} />

      <div className="flex flex-wrap gap-2">
        {EXAMPLE_QUESTIONS.map((text) => (
          <button
            key={text}
            type="button"
            onClick={() => applyExample(text)}
            className="rounded-full border bg-card px-3 py-1 text-left text-xs text-[#4b5563] transition-colors hover:border-brand hover:bg-brand-soft hover:text-brand-strong"
          >
            {text}
          </button>
        ))}
      </div>
    </form>
  );
}
