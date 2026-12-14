import { ArrowLeft, MessagesSquare, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import SectionLoader from "@/components/loaders/SectionLoader";
import { Button } from "@/components/ui/button";
import { ROUTES } from "@/constants/routes";
import QuestionBubble from "@/shared/components/QuestionBubble";
import { continueChat, forgetChat, rememberedChat } from "@/shared/currentChat";
// Allowed cross-feature import: another feature's public API hook.
import { useGetLevelsQuery } from "@/features/assistant/assistantApi";
import { getApiErrorMessage } from "@/utils/getApiErrorMessage";
import HistoryAnswer from "../components/HistoryAnswer";
import HistoryFiles from "../components/HistoryFiles";
import { detailsLine, formatWhen } from "../format";
import { useDeleteHistoryItemMutation, useGetHistoryItemQuery } from "../historyApi";

// Large screens have the past-questions panel on the left, so the back link is only for smaller ones.
const backLink = (
  <Link
    to={ROUTES.HOME}
    className="-my-2 inline-flex items-center gap-1.5 py-2 text-sm text-muted-foreground hover:text-brand-strong lg:hidden"
  >
    <ArrowLeft className="size-4" aria-hidden="true" /> Back to Ask
  </Link>
);

/**
 * One past question, shown like a conversation: the teacher's question (with class details and files)
 * as a bubble on the right, then every answer shown, in order, with each follow-up question as its
 * own bubble above its answer. Read-only: no AI call. "Continue this conversation" opens it on the
 * Ask page, where the teacher can ask follow-ups, change parts and so on (see @/shared/currentChat).
 */
export default function HistoryItemPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { data: item, isLoading, isError, error, refetch } = useGetHistoryItemQuery(id);
  const { data: levels = [] } = useGetLevelsQuery();
  const [deleteItem, { isLoading: isDeleting }] = useDeleteHistoryItemMutation();
  const [confirming, setConfirming] = useState(false);

  const levelLabel = (levelId) => levels.find((l) => l.id === levelId)?.label || levelId;

  async function remove() {
    try {
      await deleteItem(id).unwrap();
      if (id === rememberedChat()) forgetChat(); // it was the Ask page's conversation too
      toast.success("Removed from your history");
      navigate(ROUTES.HOME);
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Couldn't remove it."));
      setConfirming(false);
    }
  }

  // Open this conversation on the Ask page, to ask follow-ups or change parts of its answers.
  function carryOn() {
    continueChat(id);
    navigate(ROUTES.HOME);
  }

  if (isLoading) return <SectionLoader label="Loading…" />;

  if (isError) {
    const notFound = error?.status === 404;
    return (
      <section role="alert" className="space-y-4 py-12 text-center">
        <p className="text-sm text-destructive">
          {notFound ? "This question isn't in your history." : getApiErrorMessage(error, "Couldn't load this question.")}
        </p>
        <div className="flex justify-center gap-2">
          {!notFound && <Button variant="outline" onClick={refetch}>Try again</Button>}
          <Button variant="outline" asChild>
            <Link to={ROUTES.HOME}>Back to Ask</Link>
          </Button>
        </div>
      </section>
    );
  }

  const details = detailsLine(item.details, levelLabel);
  // "First answer" / "Another idea 1…" labels, when there was more than one idea for the first question.
  // Follow-up answers get no label: their question bubble sits above them.
  const ideaCount = item.answers.filter((a) => !a.followUp).length;
  const labelFor = (answer, index) => {
    if (answer.followUp || ideaCount < 2) return null;
    const ideaNumber = item.answers.slice(0, index + 1).filter((a) => !a.followUp).length;
    return ideaNumber === 1 ? "First answer" : `Another idea ${ideaNumber - 1}`;
  };

  return (
    <div className="space-y-6">
      {backLink}

      <header className="flex flex-col items-end gap-2">
        {/* The teacher's own name for this conversation (Rename in the history panel), when it has one. */}
        {item.title && <p className="self-start text-lg font-medium text-[#111827]">{item.title}</p>}
        <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-brand-soft px-4 py-3 text-[#1f2937]">
          <h1 className="font-sans text-base leading-relaxed font-normal break-words whitespace-pre-wrap">
            {item.question}
          </h1>
        </div>
        <p className="flex flex-wrap justify-end gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>Asked {formatWhen(item.createdAt)}</span>
          {details && <span>{details}</span>}
        </p>
        <HistoryFiles files={item.files} />
      </header>

      <section aria-label="Answers" className="space-y-6">
        {item.answers.map((answer, index) => (
          <div key={`${answer.createdAt}-${index}`} className="space-y-3">
            {answer.followUp && <QuestionBubble>{answer.followUp}</QuestionBubble>}
            {answer.followUp && answer.files?.length > 0 && (
              <div className="flex justify-end">
                <HistoryFiles files={answer.files} />
              </div>
            )}
            <HistoryAnswer answer={answer} label={labelFor(answer, index)} threadId={id} />
          </div>
        ))}
      </section>

      <div className="flex flex-wrap items-center gap-2 border-t pt-4">
        {confirming ? (
          <>
            <span className="text-sm text-[#1f2937]">
              Remove this question from your history?
              {item.files?.length > 0 && " Its attached files are deleted too."}
            </span>
            <Button variant="destructive" size="sm" onClick={remove} disabled={isDeleting}>
              Remove
            </Button>
            <Button variant="outline" size="sm" onClick={() => setConfirming(false)} disabled={isDeleting}>
              Cancel
            </Button>
          </>
        ) : (
          <>
            {/* Off-topic replies have nothing to carry on from. */}
            {item.answers.some((a) => !a.offTopic) && (
              <Button size="sm" onClick={carryOn}>
                <MessagesSquare aria-hidden="true" /> Continue this conversation
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => setConfirming(true)}>
              <Trash2 aria-hidden="true" /> Remove from history
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
