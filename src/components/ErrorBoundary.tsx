// Shows a message instead of a blank white screen when a page crashes,
// and reloads once by itself when a new version was published and an old
// page file is no longer on the server ("Failed to fetch dynamically imported module").
import { Component, type ReactNode } from "react";

const isChunkError = (e: unknown) =>
  /dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk|preload|_result\.default|reading .default./i.test(String((e as any)?.message ?? e));

/** throw away the page files saved on this device (a broken one keeps failing even after Ctrl+Shift+R) */
async function clearSavedFiles() {
  try {
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k.startsWith("taskflow-")).map((k) => caches.delete(k)));
    }
    const regs = await navigator.serviceWorker?.getRegistrations?.();
    await Promise.all((regs ?? []).map((r) => r.update().catch(() => {})));
  } catch { /* ignore */ }
}

/** files that failed: load each once more straight from the server, so the browser's cache drops a bad copy */
const badFiles = new Set<string>();
const noteBadFile = (e: unknown) => {
  const m = String((e as any)?.message ?? e).match(/https?:\/\/\S+?\.(?:js|css)/);
  if (m) badFiles.add(m[0]);
};
const refetchBadFiles = () => Promise.all([...badFiles].map((u) => fetch(u, { cache: "reload" }).catch(() => {})));

function reloadOnce() {
  try {
    const last = Number(sessionStorage.getItem("tf-chunk-reload") || 0);
    if (Date.now() - last < 10_000) return false;          // don't loop
    sessionStorage.setItem("tf-chunk-reload", String(Date.now()));
  } catch { /* storage blocked */ }
  Promise.all([clearSavedFiles(), refetchBadFiles()]).finally(() => window.location.reload());
  return true;
}

/** the "Reload" button: clear saved page files first, then load fresh */
export function hardReload() {
  Promise.all([clearSavedFiles(), refetchBadFiles()]).finally(() => window.location.reload());
}

// a page file from the previous version failed to load → reload to get the new one
if (typeof window !== "undefined") {
  // Only swallow the error when we really reload. Otherwise let it through, so the page shows the real
  // reason — swallowing it makes the page load "nothing" and crash with "reading 'default'".
  window.addEventListener("vite:preloadError", (ev) => {
    console.error("[TaskFlow] page file failed to load:", (ev as any).payload);
    noteBadFile((ev as any).payload);
    if (reloadOnce()) ev.preventDefault();
  });
}

type State = { error: Error | null; where?: string };

export default class ErrorBoundary extends Component<{ children: ReactNode; inline?: boolean }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info?: { componentStack?: string | null }) {
    console.error("[TaskFlow] page crashed:", error);
    // the first few components above the failure — tells us which part of the page broke
    const where = (info?.componentStack ?? "").split("\n").map((l) => l.trim().replace(/^at\s+/, "").split(" (")[0]).filter(Boolean).slice(0, 4).join(" ‹ ");
    if (where) this.setState({ where });
    if (isChunkError(error)) { noteBadFile(error); reloadOnce(); }
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (isChunkError(error)) {
      // a new version was just published while this page was open — not a real crash
      return (
        <div className={this.props.inline ? "py-16" : "flex min-h-screen items-center justify-center bg-background p-6"}>
          <div className="mx-auto max-w-md rounded-xl border border-border bg-card p-6 text-center shadow-sm">
            <p className="font-heading text-lg font-semibold text-ink-primary">TaskFlow was just updated</p>
            <p className="mt-2 text-sm text-ink-muted">A new version is ready. Tap Reload to open it.</p>
            <button onClick={hardReload}
              className="mt-4 inline-flex h-10 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground">
              Reload
            </button>
          </div>
        </div>
      );
    }
    return (
      <div className={this.props.inline ? "py-16" : "flex min-h-screen items-center justify-center bg-background p-6"}>
        <div className="mx-auto max-w-md rounded-xl border border-border bg-card p-6 text-center shadow-sm">
          <p className="font-heading text-lg font-semibold text-ink-primary">Something went wrong on this page</p>
          <p className="mt-2 text-sm text-ink-muted">Reload to try again. If it keeps happening, send a screenshot of this message.</p>
          <pre className="mt-3 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted p-2 text-left text-[11px] text-ink-secondary">{String(error?.message ?? error)}{this.state.where ? `\n— in ${this.state.where}` : ""}</pre>
          <button onClick={hardReload}
            className="mt-4 inline-flex h-10 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground">
            Reload
          </button>
        </div>
      </div>
    );
  }
}
