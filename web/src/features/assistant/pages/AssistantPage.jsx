import { Square, SquarePen } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useDispatch } from "react-redux";
import { useLocation } from "react-router-dom";
import { toast } from "sonner";
import { sessionEnded } from "@/api/baseApi";
import SectionLoader from "@/components/loaders/SectionLoader";
import { Button } from "@/components/ui/button";
import { ChatContainerContent, ChatContainerRoot } from "@/components/ui/chat-container";
import { ScrollButton } from "@/components/ui/scroll-button";
import { API_PATHS } from "@/constants/api";
import QuestionBubble from "@/shared/components/QuestionBubble";
import { forgetChat, openChat, rememberedChat, startJob, whenIdle } from "@/shared/currentChat";
import { detailsLine } from "@/shared/detailsLine";
import { useNewQuestion } from "@/shared/hooks/use-new-question";
// Allowed cross-feature import: another feature's public API hook (to reopen the conversation).
import { useLazyGetHistoryItemQuery } from "@/features/history/historyApi";
import { isEscapeTaken } from "@/utils/escapeTaken";
import { getApiErrorMessage } from "@/utils/getApiErrorMessage";
import { isStopped, streamAnswer } from "../answerStream";
import { answerSaved, useGetLevelsQuery, useUndoEditMutation } from "../assistantApi";
import AnswerCard from "../components/AnswerCard";
import EditableQuestion from "../components/EditableQuestion";
import FollowUpForm from "../components/FollowUpForm";
import QuestionForm from "../components/QuestionForm";
import { useAttachments } from "../hooks/use-attachments";
import { toAskRequest } from "../schemas/questionSchema";

/**
 * The Ask page, as a chat (prompt-kit). Before the first question: a welcome screen with the full
 * question form (files, class details, examples). After it: the conversation scrolls in a chat
 * container, with one input pinned underneath for follow-up questions. A new answer is read from its
 * start: the view brings the newest question to the top and stays there while the text streams in below.
 * "Another idea" asks for a different answer to the first question. New answers are streamed.
 * The open conversation is remembered (see @/shared/currentChat): after visiting a past question or
 * another page, the Ask page reopens it from the history so the teacher can carry on.
 * While an answer is being prepared, a checklist shows what's happening (steps from the server), and
 * Stop (or Esc) cancels it: the server stops the AI, so nothing is saved or paid for after that.
 */

// The page's centred column (the layout gives the Ask page the whole width, see layout/Layout).
const COLUMN = "mx-auto w-full max-w-5xl px-5";

// Where the chat scrolls to for a new answer (use-stick-to-bottom's `targetScrollTop`): not the very end,
// but the newest turn (the last element marked `data-turn`: a follow-up question with its answer, or
// "Another idea"'s answer), a little below the top edge, so the teacher reads the answer from its start
// while the rest streams in below. The first answer has no mark: the conversation's top (0) is its start.
// The library never goes past the real bottom, and leaves a teacher who has scrolled further down alone.
const TURN_GAP = 24; // px of the previous message left visible above the newest turn
function newestTurnTop(bottom, { scrollElement, contentElement }) {
  const turns = contentElement.querySelectorAll("[data-turn]");
  const turn = turns[turns.length - 1];
  if (!turn) return 0;
  const offset = turn.getBoundingClientRect().top - scrollElement.getBoundingClientRect().top;
  return Math.max(0, scrollElement.scrollTop + offset - TURN_GAP);
}

// A saved history item → its answers as the page shows them (the same shape a streamed answer has).
const fromHistory = (thread) =>
  thread.answers.map((a) => ({
    id: a.libraryId ?? null,
    answerId: a.id,
    threadId: thread.id,
    ...(a.followUp ? { followUp: a.followUp } : {}),
    answer: a.answer,
    sources: a.sources || [],
    offTopic: Boolean(a.offTopic),
    fromLibrary: Boolean(a.fromLibrary),
    files: (a.followUp ? a.files : thread.files) || [], // a follow-up keeps its own files
    editCount: a.edits?.length ?? 0,
  }));

// The "Files: …" line under a follow-up question's bubble (nothing when it had no files).
const filesMeta = (files = []) => files.length > 0 && [<span key="files">Files: {files.map((f) => f.name).join(", ")}</span>];

export default function AssistantPage() {
  const dispatch = useDispatch();
  const startNew = useNewQuestion();
  const location = useLocation();
  const { data: levels = [] } = useGetLevelsQuery();
  const [loadThread] = useLazyGetHistoryItemQuery();
  const attachments = useAttachments(); // files for the first question
  const followUpFiles = useAttachments(); // files for the next follow-up question

  const [request, setRequest] = useState(null); // the first question + class details (+ threadId once answered)
  const [shown, setShown] = useState(null); // how the first question is shown: { question, details, files }
  // Reopening the remembered conversation (after visiting another page): true while it loads.
  const [restoring, setRestoring] = useState(() => openChat(location.state?.fresh));
  const [restoreError, setRestoreError] = useState(null);
  const [formValues, setFormValues] = useState(null); // the form, kept so a failed first question isn't lost
  const [answers, setAnswers] = useState([]); // the conversation, oldest first; follow-up answers carry `followUp`
  const [pending, setPending] = useState(null); // the answer being written: { followUp?, files?, text, steps }
  const [revising, setRevising] = useState(null); // a selected part being rewritten: { answerId, start, end, text, step }
  const [changed, setChanged] = useState(null); // the part that just changed (glows briefly): { answerId, start, end }
  const [error, setError] = useState(null);
  const [undoEdit, { isLoading: isUndoing }] = useUndoEditMutation();
  const isLoading = pending !== null || revising !== null || isUndoing; // one AI job at a time
  const canStop = pending !== null || revising !== null; // streamed AI jobs can be stopped
  const stopRef = useRef(null); // the AbortController of the job being written
  const chatRef = useRef(null); // the chat container's scroll controls (use-stick-to-bottom)
  const writing = pending !== null;

  // Stop: the stream is cancelled, the server sees it and stops the AI (see answerStream.js).
  const stop = () => stopRef.current?.abort();

  // Esc stops too, while something is being written, unless it's closing a menu, dialog or inline box
  // (capture: true = we look before that has closed, see isEscapeTaken).
  useEffect(() => {
    if (!canStop) return undefined;
    const onKey = (e) => e.key === "Escape" && !isEscapeTaken(e) && stopRef.current?.abort();
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [canStop]);

  // A new answer: bring its question to the top (newestTurnTop), even if the teacher had scrolled up to
  // read something older. The chat then stays there while the answer is written below.
  useEffect(() => {
    if (writing) chatRef.current?.scrollToBottom();
  }, [writing]);

  // Stream one answer from the server. Pieces of text are collected and shown once per frame
  // (not once per piece), so long answers stay smooth. Returns true when it worked (false when it
  // failed or the teacher stopped it).
  // `followUp` / `files`: the follow-up question and the files attached to it, shown above the answer.
  async function streamInto(path, body, followUp, files = []) {
    const job = startJob(); // keeps going (and its conversation is remembered) if the teacher leaves
    const controller = new AbortController();
    stopRef.current = controller;
    setError(null);
    let text = "";
    let steps = [];
    let frame = null;
    const show = () => setPending({ followUp, files, text, steps });
    show();
    const onStep = (step) => {
      steps = [...steps, step];
      show();
    };
    const onText = (piece) => {
      text += piece;
      frame ??= requestAnimationFrame(() => {
        frame = null;
        show();
      });
    };

    try {
      const answer = await streamAnswer(path, body, { onText, onStep, signal: controller.signal });
      job.remember(answer.threadId);
      setAnswers((prev) => [...prev, answer]);
      // Remember this question's history item: "Another idea" and follow-ups are filed under it too.
      if (answer.threadId) setRequest((prev) => (prev && !prev.threadId ? { ...prev, threadId: answer.threadId } : prev));
      dispatch(answerSaved(answer.threadId));
      return true;
    } catch (err) {
      if (isStopped(err)) {
        toast("Stopped. Nothing was saved.");
        return false;
      }
      if (err?.status === 401) dispatch(sessionEnded()); // logged out meanwhile → the login page
      setError(getApiErrorMessage(err, "Couldn't get an answer. Please try again."));
      return false;
    } finally {
      if (frame) cancelAnimationFrame(frame);
      if (stopRef.current === controller) stopRef.current = null;
      setPending(null);
      job.done();
    }
  }

  // Reopen the remembered conversation, loaded fresh from the history. If its newest answer was
  // still being written when the teacher left, wait for that first, so it isn't missing.
  useEffect(() => {
    if (!restoring) return undefined;
    let live = true;
    (async () => {
      await whenIdle();
      const threadId = rememberedChat();
      try {
        const thread = threadId ? await loadThread(threadId).unwrap() : null;
        if (!live || !thread) return;
        const { age, classSize, minutes, goal } = thread.details || {};
        const files = thread.files || [];
        setRequest({ question: thread.question, age, classSize, minutes, goal, fileIds: files.map((f) => f.id), threadId: thread.id });
        setShown({ question: thread.question, details: thread.details, files: files.map((f) => f.name) });
        setAnswers(fromHistory(thread));
      } catch (err) {
        if (!live) return;
        if (err?.status === 404) forgetChat(); // deleted from the history meanwhile: start over
        else setRestoreError(getApiErrorMessage(err, "Couldn't open your conversation."));
      } finally {
        if (live) setRestoring(false);
      }
    })();
    return () => {
      live = false;
    };
  }, [restoring, loadThread]);

  function retryRestore() {
    setRestoreError(null);
    setRestoring(true);
  }

  async function handleAsk(values) {
    // The attached files travel as ids; "Another idea" reuses the same request, so the same files.
    const chips = attachments.items;
    const body = { ...toAskRequest(values), fileIds: attachments.readyIds };
    const { question, age, classSize, minutes, goal } = body;
    setFormValues(values);
    setRestoreError(null);
    setRequest(body);
    setShown({ question, details: { age, classSize, minutes, goal }, files: attachments.readyFiles.map((f) => f.name) });
    setAnswers([]);
    attachments.clear();
    // If it fails or is stopped, the welcome form comes back with the question (formValues) and its files.
    if (!(await streamInto(API_PATHS.ASK, { ...body, excludeIds: [] }))) attachments.restore(chips);
  }

  // `excludeIds` = answers already shown, so "Another idea" gets a different one.
  function handleAnother() {
    const seen = answers.map((a) => a.id).filter(Boolean);
    streamInto(API_PATHS.ASK, { ...request, excludeIds: seen });
  }

  // A follow-up, with any files attached to it. The chips clear straight away (the files show above
  // the answer being written); if it fails they come back, like the question text does.
  async function handleFollowUp(question) {
    if (isLoading) return false; // one AI job at a time
    const chips = followUpFiles.items;
    const files = followUpFiles.readyFiles;
    followUpFiles.clear();
    const body = { threadId: request.threadId, question, fileIds: files.map((f) => f.id) };
    const ok = await streamInto(API_PATHS.FOLLOW_UP, body, question, files);
    if (!ok) followUpFiles.restore(chips);
    return ok;
  }

  // "Edit and ask again": the question that `answers[index]` answers (index 0 = the first question,
  // otherwise a follow-up). Its answer and everything after it make way for the new answer straight
  // away; if asking fails, they come back (the server only replaces them once the new one is written).
  async function handleEditQuestion(index, question) {
    const target = answers[index];
    const before = { answers, shown, request };
    const isFirst = index === 0;
    setChanged(null);
    setAnswers(answers.slice(0, index));
    if (isFirst) {
      setShown({ ...shown, question });
      setRequest({ ...request, question }); // "Another idea" then asks for the edited question
    }
    const body = { threadId: request.threadId, answerId: target.answerId, question };
    const ok = await streamInto(API_PATHS.EDIT_QUESTION, body, isFirst ? undefined : question, isFirst ? [] : target.files || []);
    if (!ok) {
      setAnswers(before.answers);
      setShown(before.shown);
      setRequest(before.request);
    }
  }

  // The Edit button under a question: only for saved answers, and not while the AI is busy.
  const editFor = (index) =>
    !isLoading && request?.threadId && answers[index]?.answerId ? (question) => handleEditQuestion(index, question) : undefined;

  // Put an updated answer (after a change or an undo) in place of the old one.
  const replaceAnswer = (updated) =>
    setAnswers((prev) =>
      prev.map((a) =>
        a.answerId === updated.answerId ? { ...a, answer: updated.answer, sources: updated.sources, editCount: updated.editCount } : a
      )
    );

  // "Select a part → change it": rewrite only that part of one answer, streamed into place.
  async function handleChangePart(answer, { start, end }, instruction) {
    const job = startJob();
    const controller = new AbortController();
    stopRef.current = controller;
    setError(null);
    setChanged(null);
    let text = "";
    let step = null;
    let frame = null;
    const show = () => setRevising({ answerId: answer.answerId, start, end, text, step });
    show();
    const onStep = (next) => {
      step = next;
      show();
    };
    const onText = (piece) => {
      text += piece;
      frame ??= requestAnimationFrame(() => {
        frame = null;
        show();
      });
    };
    try {
      const updated = await streamAnswer(
        API_PATHS.REVISE,
        { threadId: request.threadId, answerId: answer.answerId, start, end, original: answer.answer.slice(start, end), instruction },
        { onText, onStep, signal: controller.signal }
      );
      replaceAnswer(updated);
      // The new part runs from `start` to wherever the old text after the part now begins.
      setChanged({ answerId: updated.answerId, start, end: updated.answer.length - (answer.answer.length - end) });
      dispatch(answerSaved(request.threadId));
    } catch (err) {
      if (isStopped(err)) toast("Stopped. The part wasn't changed.");
      else {
        if (err?.status === 401) dispatch(sessionEnded());
        setError(getApiErrorMessage(err, "Couldn't change this part. Please try again."));
      }
    } finally {
      if (frame) cancelAnimationFrame(frame);
      if (stopRef.current === controller) stopRef.current = null;
      setRevising(null);
      job.done();
    }
  }

  async function handleUndo(answer) {
    const job = startJob();
    setError(null);
    setChanged(null);
    try {
      replaceAnswer(await undoEdit({ threadId: request.threadId, answerId: answer.answerId }).unwrap());
    } catch (err) {
      setError(getApiErrorMessage(err, "Couldn't undo the change."));
    } finally {
      job.done();
    }
  }

  const errorAlert = error && (
    <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
      {error}
    </p>
  );

  if (restoring) return <SectionLoader label="Opening your conversation…" className="min-h-[50svh]" />;

  // ---------- welcome: nothing asked yet (or the first question failed) ----------
  if (answers.length === 0 && !isLoading) {
    return (
      <div className={`${COLUMN} space-y-8 pt-5 pb-12`}>
        <header className="flex flex-col items-center gap-3 pt-4 text-center">
          {/* Same round logo + bold heading pairing as the JOD web app's welcome screen. */}
          <img src="/jod_logo.png" width={96} height={96} alt="" className="size-24" />
          <h1 className="text-3xl">What are you teaching today?</h1>
          <p className="text-[#4b5563]">Lesson plans, activities and scripts, based on the Joy of Drama approach.</p>
        </header>
        {restoreError && (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"
          >
            <span className="flex-1">{restoreError}</span>
            <Button variant="outline" size="sm" onClick={retryRestore}>
              Try again
            </Button>
          </div>
        )}
        {errorAlert}
        <QuestionForm
          levels={levels}
          isLoading={isLoading}
          onSubmit={handleAsk}
          attachments={attachments}
          initialValues={formValues}
        />
      </div>
    );
  }

  // ---------- the conversation ----------
  const hasFollowUps = answers.some((a) => a.followUp);
  // Follow-ups need the conversation's history item, and something to ask about.
  const canFollowUp = Boolean(request?.threadId) && answers.some((a) => !a.offTopic);
  const details = shown && detailsLine(shown.details, levels);
  const meta = shown && [
    details && <span key="details">{details}</span>,
    shown.files.length > 0 && <span key="files">Files: {shown.files.join(", ")}</span>,
  ];

  return (
    // Fills the screen under the 60px top bar; only the chat scrolls. The scroll area spans the whole
    // width (so its scrollbar sits at the right edge), and the messages are centred inside it.
    <div className="flex h-[calc(100svh-60px)] flex-col">
      {/* Only the inner scroll area (use-stick-to-bottom's) scrolls: overflow-hidden turns off prompt-kit's outer
          overflow-y-auto, which showed a second scrollbar next to it. "Bottom" is the newest turn's start
          (newestTurnTop), so a long answer isn't followed down to its end while it's written. resize="instant":
          the library's smooth (spring) scroll overshot that point, hiding the new question. */}
      <ChatContainerRoot
        className="relative min-h-0 flex-1 overflow-hidden"
        contextRef={chatRef}
        targetScrollTop={newestTurnTop}
        resize="instant"
      >
        <ChatContainerContent className={`${COLUMN} gap-6 pt-7 pb-6`} aria-label="Conversation">
          {shown && (
            <EditableQuestion key={shown.question} meta={meta} onEdit={editFor(0)}>
              {shown.question}
            </EditableQuestion>
          )}

          {answers.map((answer, index) => {
            const isNewest = index === answers.length - 1;
            const canChange = Boolean(answer.answerId && request?.threadId) && !answer.offTopic;
            return (
              <div key={answer.answerId ?? answer.id ?? `answer-${index}`} data-turn={index > 0 || undefined} className="space-y-6">
                {answer.followUp && (
                  <EditableQuestion meta={filesMeta(answer.files)} onEdit={editFor(index)}>
                    {answer.followUp}
                  </EditableQuestion>
                )}
                <AnswerCard
                  answer={answer}
                  // "Another idea" is for the first question: offered on the newest answer until a follow-up is asked.
                  onAnother={isNewest && !answer.offTopic && !hasFollowUps ? handleAnother : undefined}
                  busy={isLoading}
                  onChangePart={canChange ? (part, instruction) => handleChangePart(answer, part, instruction) : undefined}
                  revising={revising?.answerId === answer.answerId ? revising : null}
                  changed={changed?.answerId === answer.answerId ? changed : null}
                  onUndo={answer.editCount > 0 ? () => handleUndo(answer) : undefined}
                  tip={isNewest}
                />
              </div>
            );
          })}

          {pending && (
            <div data-turn={answers.length > 0 || undefined} className="space-y-6">
              {pending.followUp && <QuestionBubble meta={filesMeta(pending.files)}>{pending.followUp}</QuestionBubble>}
              <AnswerCard
                answer={{ answer: pending.text, followUp: pending.followUp }}
                writing
                steps={pending.steps}
                loadingLabel={pending.followUp ? "Getting your answer ready" : "Getting your lesson ready"}
              />
            </div>
          )}
        </ChatContainerContent>
        {/* Positioned on the button itself, not on a wrapper: when it's hidden (at the bottom) it lets clicks
            through, while a wrapper box would sit invisibly over the answer's buttons (Copy, Download PDF). */}
        <ScrollButton
          aria-label="Scroll to the newest answer"
          className="absolute bottom-3 left-1/2 -translate-x-1/2 bg-card shadow-md"
        />
      </ChatContainerRoot>

      {/* Small screens (phone upright or sideways): less padding and no "New question" row (it's in the history
          drawer), so answers keep the screen. */}
      <div className={`${COLUMN} space-y-2 border-t bg-background pt-3 pb-4 compact:pt-2 compact:pb-2`}>
        {errorAlert}
        {canFollowUp ? (
          <FollowUpForm
            isLoading={isLoading}
            onSubmit={handleFollowUp}
            onStop={canStop ? stop : undefined}
            attachments={followUpFiles}
          />
        ) : canStop ? (
          // The first answer: no follow-up box yet, so Stop gets its own button.
          <div className="flex justify-center">
            <Button
              type="button"
              variant="outline"
              onClick={(e) => {
                e.preventDefault(); // a click must only stop, never send anything
                stop();
              }}
              className="gap-2 rounded-full"
            >
              <Square className="size-3.5 fill-current" aria-hidden="true" /> Stop writing
            </Button>
          </div>
        ) : (
          !isLoading && <p className="text-sm text-muted-foreground">Start a new question to ask about something else.</p>
        )}
        <div className="flex justify-end compact:hidden">
          <Button variant="ghost" size="sm" onClick={startNew} disabled={isLoading} className="text-[#4b5563]">
            <SquarePen aria-hidden="true" /> New question
          </Button>
        </div>
      </div>
    </div>
  );
}
