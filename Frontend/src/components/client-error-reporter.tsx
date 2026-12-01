"use client";

import { useEffect } from "react";
import { flushClientErrors, recordClientFailure, reportScriptError } from "./client-error-reporting";

export function ClientErrorReporter() {
  useEffect(() => {
    function onError(event: Event) {
      if (event instanceof ErrorEvent) reportScriptError(event);
    }
    function onRejection(event: PromiseRejectionEvent) {
      if (event.reason?.name === "AbortError") return;
      recordClientFailure("rejection");
    }
    void flushClientErrors();
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    window.addEventListener("online", flushClientErrors);
    window.addEventListener("focus", flushClientErrors);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
      window.removeEventListener("online", flushClientErrors);
      window.removeEventListener("focus", flushClientErrors);
    };
  }, []);

  return null;
}
