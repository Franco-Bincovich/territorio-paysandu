import { buildAssetPattern, clientErrorKinds, renderReferencePattern, requestReferencePattern } from "../../shared/client-errors";
import { authError } from "./mariadb/http";
import { observeRequest } from "./observability";
import { requestLimits } from "./request-limits";
import { checkOrigin, HttpError, jsonBody } from "./security";

export function clientErrors(request: Request) {
  return observeRequest("/api/client-errors", async () => {
    const headers = { "Cache-Control": "private, no-store" };
    if (request.method !== "POST") return Response.json({ error: {
      code: "METHOD_NOT_ALLOWED", message: "Método no permitido.",
    } }, { status: 405, headers: { ...headers, Allow: "POST" } });

    let release = () => {};
    try {
      const origin = process.env.APP_ORIGIN ?? "http://127.0.0.1:3000";
      checkOrigin(request, origin);
      if (new URL(request.url).search) throw new HttpError(400, "VALIDATION", "Solicitud inválida.");
      release = await requestLimits().enter(request, ["client-errors"]);
      const body = await jsonBody(request, { maxBytes: 1024, timeoutMs: 1000 });
      const { reference, kind, digest, asset, line, column } = body;
      const location = (value: unknown) => value === undefined ||
        typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 9_999_999;
      if (Object.keys(body).some(key => !["reference", "kind", "digest", "asset", "line", "column"].includes(key)) ||
          typeof reference !== "string" || !requestReferencePattern.test(reference) ||
          !clientErrorKinds.some(value => value === kind) ||
          digest !== undefined && (kind !== "render" || typeof digest !== "string" || !renderReferencePattern.test(digest)) ||
          asset !== undefined && (typeof asset !== "string" || !buildAssetPattern.test(asset)) ||
          !location(line) || !location(column))
        throw new HttpError(400, "VALIDATION", "Solicitud inválida.");
      console.warn(JSON.stringify({ event: "client.failed", reference, kind, digest, asset, line, column }));
      return new Response(null, { status: 204, headers });
    } catch (error) {
      return authError(error);
    } finally {
      release();
    }
  });
}
