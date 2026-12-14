import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowUp, PencilLine } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { CHANGE_PART_DEFAULTS, QUICK_CHANGES, changePartSchema } from "../schemas/changePartSchema";

/**
 * The floating "Change this part" button shown under a selection in an answer, and the box that
 * opens from it: what should change, typed or one of the quick choices.
 * - `top`: where to show it (pixels from the top of the answer)
 * - `onOpen()`: the box opened (the selection must be kept from now on)
 * - `onCancel()`: closed without sending
 * - `onSubmit(instruction)`: send the change
 */
export default function ChangePartPopover({ top, onOpen, onCancel, onSubmit }) {
  const [open, setOpen] = useState(false);
  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors },
  } = useForm({ resolver: zodResolver(changePartSchema), defaultValues: CHANGE_PART_DEFAULTS });

  const send = handleSubmit(({ instruction }) => {
    setOpen(false);
    onSubmit(instruction.trim());
  });

  const onOpenChange = (next) => {
    setOpen(next);
    if (next) onOpen();
    else onCancel();
  };

  return (
    <div className="absolute right-4 z-10" style={{ top }}>
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger asChild>
          <Button
            size="sm"
            // Keep the text selected: a normal mouse-down here would clear it before the click.
            onMouseDown={(e) => e.preventDefault()}
            className="rounded-full bg-brand text-white shadow-md hover:bg-[#d1226b]"
          >
            <PencilLine aria-hidden="true" /> Change this part
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-80 space-y-3">
          <form onSubmit={send} noValidate className="space-y-3">
            <Field data-invalid={!!errors.instruction}>
              <FieldLabel htmlFor="change-part" className="text-sm text-[#1f2937]">
                How should the highlighted part change?
              </FieldLabel>
              <div className="flex gap-2">
                <Input
                  id="change-part"
                  autoFocus
                  autoComplete="off"
                  placeholder="e.g. Make it calmer"
                  aria-invalid={!!errors.instruction}
                  className="bg-card"
                  {...register("instruction")}
                />
                <Button type="submit" size="icon" aria-label="Change it" className="shrink-0 bg-brand text-white hover:bg-[#d1226b]">
                  <ArrowUp aria-hidden="true" />
                </Button>
              </div>
              <FieldError errors={[errors.instruction]} />
            </Field>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_CHANGES.map((text) => (
                <button
                  key={text}
                  type="button"
                  onClick={() => {
                    setValue("instruction", text);
                    send();
                  }}
                  className="rounded-full border bg-card px-2.5 py-1 text-xs text-[#4b5563] transition-colors hover:border-brand hover:bg-brand-soft hover:text-brand-strong"
                >
                  {text}
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">Only the highlighted part is rewritten; the rest stays as it is.</p>
          </form>
        </PopoverContent>
      </Popover>
    </div>
  );
}
