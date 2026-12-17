import { STORAGE_KEYS } from "@/constants/storage";
import { sessionStore } from "@/utils/storage";

// THE CONVERSATION OPEN ON THE ASK PAGE, kept while the teacher looks at other pages.
// Used by the Ask page (assistant) and the history feature: the panel's row links back to the open
// conversation, and "Continue this conversation" on a past question makes that one the open one.
//
// The Ask page's conversation is page state, so it's gone when the teacher opens a past question.
// To bring it back, only its history id is kept here (sessionStorage: this browser tab, and it
// survives a reload). When the Ask page opens again it loads that conversation from the history
// (RTK Query) and carries on: follow-ups, "Another idea" and changes all work as before.
//
// An answer that is still being written when the teacher leaves keeps going (the server saves it
// to the history either way). `startJob` tracks it, so the Ask page can wait for it when it opens
// again instead of showing the conversation without its newest answer.

let generation = 0; // goes up on "New question": jobs of the old conversation can't bring it back
let running = null; // the AI job still running for the current conversation (a promise), if any

/** History id of the conversation to reopen on the Ask page, or null. */
export const rememberedChat = () => sessionStore.get(STORAGE_KEYS.CURRENT_CHAT);

/** Start over: the Ask page opens empty from now on. */
export function forgetChat() {
  generation += 1;
  running = null;
  sessionStore.remove(STORAGE_KEYS.CURRENT_CHAT);
}

/** Options for navigate(ROUTES.HOME, …) that make the Ask page start over, even when it's already open (see AppRoutes). */
export const freshPage = () => ({ state: { fresh: Date.now() } });

/** Make a past question the Ask page's conversation (then open the Ask page), to carry on with it. */
export function continueChat(threadId) {
  if (threadId === rememberedChat()) return; // already open there (maybe with an answer still being written)
  forgetChat(); // the old conversation's running jobs can't take its place back
  sessionStore.set(STORAGE_KEYS.CURRENT_CHAT, threadId);
}

/**
 * Call when the Ask page opens, with `location.state?.fresh` ("New question" sets it, see AppRoutes).
 * A new "New question" click forgets the old conversation; a reload of the same page doesn't.
 * Returns true when there's a conversation to reopen (or a job to wait for first).
 */
export function openChat(fresh) {
  if (fresh && sessionStore.get(STORAGE_KEYS.NEW_CHAT_SEEN) !== String(fresh)) {
    sessionStore.set(STORAGE_KEYS.NEW_CHAT_SEEN, String(fresh));
    forgetChat();
  }
  return Boolean(rememberedChat() || running);
}

/** Resolves once no AI job of the current conversation is running. */
export async function whenIdle() {
  while (running) await running;
}

/**
 * Track one AI job (an answer, a follow-up, a change). `remember(threadId)` keeps the conversation it
 * belongs to; call `done()` when the job ends, whether it worked or not.
 */
export function startJob() {
  const gen = generation;
  let finish;
  const job = new Promise((resolve) => (finish = resolve));
  running = job;
  return {
    remember(threadId) {
      if (threadId && gen === generation) sessionStore.set(STORAGE_KEYS.CURRENT_CHAT, threadId);
    },
    done() {
      if (running === job) running = null;
      finish();
    },
  };
}
