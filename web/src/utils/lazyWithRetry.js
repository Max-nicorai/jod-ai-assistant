import { lazy } from "react";
import { STORAGE_KEYS } from "@/constants/storage";
import { isChunkLoadError } from "@/utils/chunkErrors";
import { sessionStore } from "@/utils/storage";

const RELOAD_COOLDOWN_MS = 60_000;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Reloads the page at most once per RELOAD_COOLDOWN_MS to recover from a stale or missing chunk.
 * If sessionStorage can't hold the guard, it does NOT reload (a guard that can't be stored
 * can't stop a loop). The error then reaches LazyErrorBoundary, which offers a manual Reload.
 * Returns true if a reload was started.
 */
export function reloadOnceForChunkError() {
  if (!sessionStore.isAvailable()) return false;
  const last = Number(sessionStore.get(STORAGE_KEYS.CHUNK_RELOAD_AT)) || 0;
  if (Date.now() - last < RELOAD_COOLDOWN_MS) return false;
  if (!sessionStore.set(STORAGE_KEYS.CHUNK_RELOAD_AT, String(Date.now()))) return false;
  window.location.reload();
  return true;
}

/**
 * Retries chunk-load failures with backoff, then does one guarded reload.
 * Errors that aren't chunk-load failures (e.g. the module throws while evaluating) are rethrown
 * immediately. They are bugs, and retrying or reloading would only hide them.
 */
export async function loadWithRetry(factory, { retries = 2, delayMs = 400 } = {}) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await factory();
    } catch (error) {
      if (!isChunkLoadError(error)) throw error;
      lastError = error;
      if (attempt < retries) await wait(delayMs * 2 ** attempt);
    }
  }
  if (reloadOnceForChunkError()) return new Promise(() => {}); // stay suspended until the reload
  throw lastError;
}

/** React.lazy() with loadWithRetry. Use it for every route page. */
export const lazyWithRetry = (factory, options) => lazy(() => loadWithRetry(factory, options));
