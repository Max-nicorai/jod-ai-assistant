import { Message } from "@/components/ui/message";

/**
 * A teacher's question shown as a chat bubble on the right (prompt-kit Message), with optional
 * small print under it (`meta`: class details, attached files). Used on the Ask page and in the history.
 * (Not prompt-kit's MessageContent: it imports prompt-kit's Markdown + shiki, ~125 KB we don't need.)
 */
export default function QuestionBubble({ children, meta }) {
  return (
    <Message className="flex-col items-end gap-1.5">
      <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-brand-soft px-4 py-3 text-base leading-relaxed break-words whitespace-pre-wrap text-[#1f2937]">
        <span className="sr-only">You asked: </span>
        {children}
      </div>
      {meta && <div className="flex max-w-[85%] flex-wrap justify-end gap-x-3 gap-y-1 text-xs text-muted-foreground">{meta}</div>}
    </Message>
  );
}
