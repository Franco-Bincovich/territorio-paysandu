import {
  buildAssetPattern, renderReferencePattern,
  type ClientErrorEvent, type ClientErrorKind,
} from "../../../shared/client-errors";

const storageKey = "territory-client-errors-v1";
const maxPending = 20;
let pending: ClientErrorEvent[] | undefined;
let sending = false;
let retryTimer: number | undefined;
let retryDelay = 3000;

function pendingReports() {
  if (!pending) {
    pending = [];
    try {
      const stored: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? "[]");
      if (Array.isArray(stored)) pending = stored.slice(-maxPending);
    } catch { /* The in-memory queue still works if storage is unavailable. */ }
  }
  return pending;
}

function persistReports() {
  try { sessionStorage.setItem(storageKey, JSON.stringify(pendingReports())); }
  catch { /* Storage can be disabled by the browser. */ }
}

export async function flushClientErrors() {
  if (sending || !navigator.onLine) return;
  if (retryTimer !== undefined) {
    window.clearTimeout(retryTimer);
    retryTimer = undefined;
  }
  const queue = pendingReports();
  sending = true;
  try {
    while (queue.length) {
      const report = queue[0];
      const response = await fetch("/api/client-errors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "omit",
        body: JSON.stringify(report),
        signal: AbortSignal.timeout(5000),
      });
      if (response.status >= 500 || response.status === 429) break;
      const index = queue.indexOf(report);
      if (index >= 0) queue.splice(index, 1);
      persistReports();
    }
  } catch { /* Keep pending references for the next attempt. */ }
  finally {
    sending = false;
    if (!queue.length) retryDelay = 3000;
    else if (navigator.onLine) {
      retryTimer = window.setTimeout(() => void flushClientErrors(), retryDelay);
      retryDelay = Math.min(retryDelay * 2, 60000);
    }
  }
}

export function recordClientFailure(
  kind: ClientErrorKind,
  details: Pick<ClientErrorEvent, "asset" | "line" | "column" | "digest"> = {},
) {
  if (typeof window === "undefined") return;
  const reference = crypto.randomUUID();
  const queue = pendingReports();
  queue.push({ reference, kind, ...details });
  if (queue.length > maxPending) queue.shift();
  persistReports();
  void flushClientErrors();
}

export function reportClientFailure(kind: ClientErrorKind, message: string) {
  recordClientFailure(kind);
  return new Error(message);
}

export function reportRenderError(error: Error & { digest?: string }) {
  const digest = error.digest && renderReferencePattern.test(error.digest) ? error.digest : undefined;
  recordClientFailure("render", { digest });
}

export function reportScriptError(event: ErrorEvent) {
  let asset: string | undefined;
  if (event.filename) {
    let source: URL;
    try { source = new URL(event.filename, window.location.origin); }
    catch { return; }
    if (source.origin !== window.location.origin) return;
    const name = source.pathname.split("/").at(-1);
    if (source.pathname.startsWith("/_next/static/") && name && buildAssetPattern.test(name)) asset = name;
  }
  recordClientFailure("script", {
    asset, line: event.lineno || undefined, column: event.colno || undefined,
  });
}
