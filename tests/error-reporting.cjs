const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { test } = require("node:test");
require("../scripts/register-runtime-ts.cjs");

const { captureRequestError, currentRequestId, observeRequest } = require("../Backend/server/observability.ts");
const { clientErrors } = require("../Backend/server/client-errors.ts");
const { MemoryQuotaStore, RequestLimits } = require("../Backend/server/request-limits.ts");

test("correlates a handled error with the API response and omits sensitive input", async () => {
  let logged;
  const response = await observeRequest("/api/search", async () => {
    captureRequestError(Object.assign(new Error("personal-search-value password=secret"), { code: "ER_TEST" }));
    return Response.json({ error: { code: "SOURCE_UNAVAILABLE", message: "Intentá nuevamente." } }, { status: 503 });
  }, event => { logged = event; });
  assert.equal(response.headers.get("x-request-id"), logged.requestId);
  assert.equal(logged.errorCode, "SOURCE_UNAVAILABLE");
  assert.equal(logged.diagnostic.code, "ER_TEST");
  assert.doesNotMatch(JSON.stringify(logged), /personal-search-value|password=secret/);
  assert.equal((await response.json()).error.code, "SOURCE_UNAVAILABLE");
});

test("an unexpected exception returns a safe message and its diagnostic reference", async () => {
  let logged;
  const response = await observeRequest("/api/session", async () => {
    assert.ok(currentRequestId());
    throw new TypeError("private internal value");
  }, event => { logged = event; });
  assert.equal(response.status, 500);
  assert.equal(response.headers.get("x-request-id"), logged.requestId);
  assert.equal(logged.diagnostic.kind, "TypeError");
  assert.doesNotMatch(JSON.stringify(await response.json()), /private internal value/);
  assert.doesNotMatch(JSON.stringify(logged), /private internal value/);
});

test("browser error reports accept only same-origin structured diagnostics", async t => {
  const warn = t.mock.method(console, "warn", () => {});
  t.mock.method(console, "info", () => {});
  const origin = new URL(process.env.APP_ORIGIN ?? "http://127.0.0.1:3000").origin;
  const reference = randomUUID();
  const report = (body, source = origin) => clientErrors(new Request(origin + "/api/client-errors", {
    method: "POST", headers: { origin: source, "content-type": "application/json" }, body: JSON.stringify(body),
  }));
  const valid = { reference, kind: "script", asset: "chunk.js", line: 12 };
  assert.equal((await report(valid)).status, 204);
  assert.equal((await report(valid, "https://external.invalid")).status, 403);
  assert.equal((await report({ ...valid, message: "do not log this" })).status, 400);
  assert.equal((await report({ ...valid, asset: "x".repeat(1100) })).status, 413);
  assert.equal(warn.mock.callCount(), 1);
  assert.deepEqual(JSON.parse(warn.mock.calls[0].arguments[0]), { event: "client.failed", ...valid });
});

test("browser diagnostics have their own concurrency budget", async () => {
  const limits = new RequestLimits(new MemoryQuotaStore(), { NODE_ENV: "test" });
  const origin = "http://127.0.0.1";
  const browserReport = new Request(origin + "/api/client-errors", { method: "POST" });
  const apiRequest = new Request(origin + "/api/search");
  const first = await limits.enter(browserReport, ["client-errors"]);
  const second = await limits.enter(browserReport, ["client-errors"]);
  await assert.rejects(limits.enter(browserReport, ["client-errors"]), error => error.status === 429);
  const activeApi = [];
  try {
    for (let index = 0; index < 12; index++) activeApi.push(await limits.enter(apiRequest, ["search"]));
    await assert.rejects(limits.enter(apiRequest, ["search"]), error => error.status === 429);
    first();
    (await limits.enter(browserReport, ["client-errors"]))();
  } finally {
    first();
    second();
    activeApi.forEach(release => release());
  }
});
