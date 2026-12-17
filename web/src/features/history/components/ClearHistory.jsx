import { Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ROUTES } from "@/constants/routes";
import { forgetChat, freshPage, rememberedChat } from "@/shared/currentChat";
import { getApiErrorMessage } from "@/utils/getApiErrorMessage";
import { useClearHistoryMutation } from "../historyApi";

/**
 * "Clear history" at the bottom of the history panel: deletes every past question of this browser,
 * with their attached files, after asking first. JOD's answer library keeps the answers.
 */
export default function ClearHistory({ count }) {
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const [clearHistory, { isLoading }] = useClearHistoryMutation();
  const openRef = useRef(null);

  function cancel() {
    setConfirming(false);
    requestAnimationFrame(() => openRef.current?.focus());
  }

  async function clear() {
    try {
      const { deleted } = await clearHistory().unwrap();
      toast.success(deleted === 1 ? "Deleted 1 question from your history" : `Deleted ${deleted} questions from your history`);
      setConfirming(false);
      // Only now, with everything deleted, leave an open past question or start the Ask page over. Any earlier,
      // and the Ask page could load its conversation again just before it's deleted. (The address is read here,
      // not when the button was pressed: the teacher may have opened another page meanwhile.)
      const { pathname } = window.location;
      const hadChat = Boolean(rememberedChat()); // the Ask page's conversation was deleted too: it starts over
      if (hadChat) forgetChat();
      if (pathname.startsWith(ROUTES.HISTORY) || (pathname === ROUTES.HOME && hadChat)) {
        navigate(ROUTES.HOME, hadChat ? freshPage() : undefined);
      }
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Couldn't clear your history."));
      cancel();
    }
  }

  return (
    <div className="border-t p-3">
      {confirming ? (
        <div
          role="group"
          aria-label="Confirm clear history"
          data-closes-on-esc // so Esc here doesn't also stop an answer being written
          onKeyDown={(e) => e.key === "Escape" && !isLoading && cancel()}
        >
          <p className="text-sm text-[#1f2937]">
            Delete all {count} {count === 1 ? "question" : "questions"} and their attached files?
          </p>
          <p className="text-xs text-muted-foreground">This can't be undone.</p>
          <div className="mt-2 flex gap-2">
            <Button variant="destructive" size="sm" onClick={clear} disabled={isLoading}>
              {isLoading ? "Deleting…" : "Delete all"}
            </Button>
            <Button variant="outline" size="sm" onClick={cancel} disabled={isLoading} autoFocus>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <button
          ref={openRef}
          type="button"
          onClick={() => setConfirming(true)}
          className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm text-muted-foreground transition-colors hover:bg-[#f2f2f2] hover:text-destructive focus-visible:ring-2 focus-visible:ring-brand/30 focus-visible:outline-none"
        >
          <Trash2 className="size-4 shrink-0" aria-hidden="true" />
          Clear history
        </button>
      )}
    </div>
  );
}
