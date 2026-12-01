import { randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { HttpError } from "./security";

type Diagnostic = { kind: string; code?: string; frames: string[] };
const requestContext = new AsyncLocalStorage<{ requestId: string; diagnostic?: Diagnostic }>();
export const currentRequestId = () => requestContext.getStore()?.requestId;

function diagnosticCode(value: unknown) {
  return typeof value === "string" && /^[A-Z][A-Z0-9_]{1,63}$/.test(value) ? value : undefined;
}

function diagnostic(error: unknown): Diagnostic {
  if (!(error instanceof Error)) return { kind: "UnknownError", frames: [] };
  const kind = ["TypeError", "RangeError", "ReferenceError", "SyntaxError", "AbortError"].includes(error.name)
    ? error.name : error instanceof HttpError ? "HttpError" : "Error";
  const code = diagnosticCode((error as Error & { code?: unknown }).code);
  const frames = (error.stack ?? "").split("\n").slice(1, 11).flatMap(frame => {
    if (!/^\s+at\s/.test(frame)) return [];
    const location = /(?:[/\\])([\w.-]+\.[cm]?[jt]sx?:\d{1,7}:\d{1,7})\)?\s*$/.exec(frame);
    return location ? [location[1]] : [];
  }).slice(0, 5);
  return { kind, ...(code ? { code } : {}), frames };
}

export function captureRequestError(error: unknown) {
  const context = requestContext.getStore();
  if (context && (!(error instanceof HttpError) || error.status >= 500))
    context.diagnostic ??= diagnostic(error);
}

export function recordServerRenderError(error: unknown) {
  const digest = error instanceof Error ? (error as Error & { digest?: unknown }).digest : undefined;
  console.error(JSON.stringify({ event: "render.failed",
    reference: typeof digest === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(digest) ? digest : undefined,
    ...diagnostic(error) }));
}

export const routes = {
  "/api/notification-lots": ["GET"],
  "/api/notification-lots/{id}": ["GET"],
  "/api/notification-lots/{id}/export": ["GET"],
  "/api/expedientes": ["GET"],
  "/api/admin/capabilities": ["GET"],
  "/api/admin/permissions": ["GET", "PATCH"],
  "/api/admin/audit": ["GET"],
  "/api/expedientes/generar": ["POST"],
  "/api/expedientes/{id}/exportar": ["GET"],
  "/api/admin/users": ["GET", "POST"],
  "/api/admin/users/{id}": ["PATCH"],
  "/api/admin/users/{id}/reset-password": ["POST"],
  "/api/parcels/{padCod}/expedientes": ["GET"],
  "/api/expedientes/{id}/contenido": ["GET"],
  "/api/expedientes/{id}/descarga": ["GET"],
  "/api/auth/login": ["POST"],
  "/api/auth/logout": ["POST"],
  "/api/auth/password": ["POST"],
  "/api/session": ["GET"],
  "/api/client-errors": ["POST"],
  "/api/module-access": ["GET"],
  "/api/search": ["GET"],
  "/api/parcel-images": ["GET"],
  "/api/parcel-image/{kind}": ["GET"],
  "/api/parcels/{locality}/{parcel}": ["GET"],
  "/api/consultations": ["GET", "POST"],
  "/api/consultations/capabilities": ["GET"],
  "/api/consultations/localities": ["GET"],
  "/api/consultations/{id}": ["GET", "PATCH"],
} as const;
export type RouteTemplate = keyof typeof routes | "unmatched";
export type RequestEvent = Readonly<{
  event: "http.request.completed";
  requestId: string;
  route: RouteTemplate;
  status: number;
  durationMs: number;
  errorCode?: string;
  diagnostic?: Diagnostic;
}>;
export type RequestLogger = (event: RequestEvent) => void;
export function routeTemplate(segments: readonly string[]): RouteTemplate {
  const staticPath = `/api/${segments.join("/")}`;
  if (Object.hasOwn(routes, staticPath))
    return staticPath as keyof typeof routes;
  if (segments[0] === "notification-lots") {
    if (segments.length === 2) return "/api/notification-lots/{id}";
    if (segments.length === 3 && segments[2] === "export") return "/api/notification-lots/{id}/export";
  }
  if (segments[0] === "admin" && segments[1] === "users") {
    if (segments.length === 3) return "/api/admin/users/{id}";
    if (segments.length === 4 && segments[3] === "reset-password") return "/api/admin/users/{id}/reset-password";
  }
  if (segments.length === 3 && segments[0] === "parcels" && segments[2] === "expedientes")
    return "/api/parcels/{padCod}/expedientes";
  if (segments.length === 3 && segments[0] === "expedientes") {
    if (segments[2] === "contenido") return "/api/expedientes/{id}/contenido";
    if (segments[2] === "exportar") return "/api/expedientes/{id}/exportar";
    if (segments[2] === "descarga") return "/api/expedientes/{id}/descarga";
  }
  if (segments.length === 3 && segments[0] === "parcels")
    return "/api/parcels/{locality}/{parcel}";
  if (segments.length === 2 && segments[0] === "consultations")
    return "/api/consultations/{id}";
  if (segments.length === 2 && segments[0] === "parcel-image")
    return "/api/parcel-image/{kind}";
  return "unmatched";
}
export const structuredLogger: RequestLogger = (event) => {
  // Reconstruct the allowlist rather than serializing arbitrary caller properties.
  const log = event.status >= 500 ? console.error : console.info;
  log(
    JSON.stringify({
      event: event.event,
      requestId: event.requestId,
      route: event.route,
      status: event.status,
      durationMs: event.durationMs,
      errorCode: event.errorCode,
      diagnostic: event.diagnostic,
    }),
  );
};
export async function observeRequest(
  route: RouteTemplate,
  operation: () => Promise<Response>,
  logger: RequestLogger = structuredLogger,
): Promise<Response> {
  const requestId = randomUUID(); // Never copy an untrusted inbound correlation header.
  const context: { requestId: string; diagnostic?: Diagnostic } = { requestId };
  const start = performance.now();
  let status = 500;
  let errorCode: string | undefined;
  try {
    const result = await requestContext.run(context, operation);
    status = result.status;
    result.headers.set("X-Request-ID", requestId);
    if (status >= 400) {
      errorCode = `HTTP_${status}`;
      if (!result.bodyUsed && result.headers.get("content-type")?.startsWith("application/json")) {
        try {
          const payload = await result.clone().json();
          errorCode = diagnosticCode(payload?.error?.code) ?? errorCode;
        } catch { /* Diagnostics must not change the response. */ }
      }
    }
    return result;
  } catch (error) {
    status = 500;
    errorCode = "INTERNAL_ERROR";
    context.diagnostic ??= diagnostic(error);
    return Response.json({ error: { code: errorCode, message: "Ocurrió un error inesperado. Intentá nuevamente." } },
      { status, headers: { "X-Request-ID": requestId, "Cache-Control": "private, no-store" } });
  } finally {
    const event = Object.freeze({
      event: "http.request.completed" as const,
      requestId,
      route,
      status,
      ...(errorCode ? { errorCode } : {}),
      ...(status >= 500 && context.diagnostic ? { diagnostic: context.diagnostic } : {}),
      durationMs: Math.max(
        0,
        Math.round((performance.now() - start) * 100) / 100,
      ),
    });
    try {
      logger(event);
    } catch {
      /* Telemetry failure cannot expose errors or break the request. */
    }
  }
}
