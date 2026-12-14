import { Component } from "react";
import { IS_DEV } from "@/config/env";
import { isChunkLoadError } from "@/utils/chunkErrors";

/**
 * Catches render errors (including failed lazy chunks) below it.
 * - Pass `resetKey={location.pathname}` so navigating away clears the error.
 * - Optional `fallback({ error, isChunkError, retry, reload })` render prop for custom UI.
 */
export default class LazyErrorBoundary extends Component {
  state = { error: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error) {
    return { error };
  }

  // Navigating (a new resetKey) clears the error without an extra setState-after-update render.
  static getDerivedStateFromProps(props, state) {
    if (props.resetKey === state.resetKey) return null;
    return { resetKey: props.resetKey, error: null };
  }

  componentDidCatch(error, info) {
    if (IS_DEV) console.error("[LazyErrorBoundary]", error, info?.componentStack);
  }

  retry = () => {
    // React.lazy caches a rejected import, so only a reload can truly retry a chunk error.
    if (isChunkLoadError(this.state.error)) return this.reload();
    this.setState({ error: null });
    this.props.onReset?.();
  };

  reload = () => window.location.reload();

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    const isChunkError = isChunkLoadError(error);
    if (this.props.fallback) {
      return this.props.fallback({ error, isChunkError, retry: this.retry, reload: this.reload });
    }

    return (
      <div role="alert" className="flex min-h-[50vh] flex-col items-center justify-center gap-4 p-6 text-center">
        <h2 className="text-lg font-semibold">
          {isChunkError ? "This part of the app couldn't be loaded" : "Something went wrong"}
        </h2>
        <p className="max-w-md text-sm text-muted-foreground">
          {isChunkError
            ? "You may be offline, or a new version was released. Reloading usually fixes it."
            : "An unexpected error occurred while showing this section."}
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={this.retry}
            className="rounded-md border px-4 py-2 text-sm font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Retry
          </button>
          <button
            type="button"
            onClick={this.reload}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Reload
          </button>
        </div>
      </div>
    );
  }
}
