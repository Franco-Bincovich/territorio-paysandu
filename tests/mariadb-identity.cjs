const assert = require("node:assert/strict");
const { test } = require("node:test");
require("../scripts/register-runtime-ts.cjs");

const { createConsultationHttp } = require("../Backend/server/consultations/http.ts");
const { createMariaHttp } = require("../Backend/server/mariadb/http.ts");
const { createAdminHttp } = require("../Backend/server/admin/http.ts");
const { AdminService } = require("../Backend/server/admin/service.ts");
const { createInput } = require("../Backend/server/admin/contracts.ts");
const { passwordIssues } = require("../shared/password-policy.ts");
const { createMariaAuth, hashPassword } = require("../Backend/server/mariadb/auth.ts");
const { MariaAuthStore } = require("../Backend/server/mariadb/store.ts");
const { configuredLocalNotificationLots, configuredNotificationLots } = require("../Backend/server/notification-lots/http.ts");
const { ROLES } = require("../shared/permissions.ts");

const id = "12345678-1234-1234-1234-123456789012";
const row = { USER_ID: id, USERNAME: "Franco", ENABLED: 1, ROLE: "administrator", MUST_CHANGE_PASSWORD: 0 };

test("MariaDB resolves the canonical key and rejects ambiguous or inconsistent records", async () => {
  let rows = [row];
  const store = new MariaAuthStore({
    async getConnection() {
      return {
        async query(sql, params) {
          if (sql.startsWith("SET")) return;
          assert.match(sql, /u\.USERNAME_KEY = \? AND u\.DELETED_AT IS NULL LIMIT 2/);
          assert.deepEqual(params, [Buffer.from("franco")]);
          return rows;
        },
        async release() {},
      };
    },
  });
  for (const spelling of ["Franco", "franco", "FRANCO", " Ｆｒａｎｃｏ "]) {
    assert.equal((await store.findUser(spelling)).username, "Franco");
  }
  rows = [];
  assert.equal(await store.findUser("Franco"), null);
  rows = [{ ...row, USERNAME: "different" }];
  assert.equal(await store.findUser("Franco"), null);
  rows = [row, { ...row, USERNAME: "FRANCO" }];
  assert.equal(await store.findUser("Franco"), null);
});

test("MariaDB session preserves the real role and all platform roles may read consultations", async () => {
  const origin = "http://127.0.0.1:3105";
  const limits = { async enter() { return () => {}; }, async user() {} };
  const consultations = createConsultationHttp({}, { async list() { return { consultations: [] }; } },
    async () => {}, () => true);
  for (const role of ROLES) {
    const auth = { async identify() {
      return { id, username: "QA", role, enabled: true, mustChangePassword: false, sessionExpiresAt: Date.now() + 60_000 };
    } };
    const handler = createMariaHttp(auth, origin, undefined, consultations, limits);
    const session = await handler(new Request(origin + "/api/session"), ["session"]);
    assert.equal((await session.json()).user.role, role);
    const list = await handler(new Request(origin + "/api/consultations"), ["consultations"]);
    assert.equal(list.status, 200);
  }
});

test("Synthetic QA lots retain their loopback guard and are administrator only", () => {
  const env = {
    NODE_ENV: "development", AUTH_PROVIDER: "mariadb-test", MARIADB_AUTH_TEST_ENABLED: "true",
    NOTIFICATION_LOTS_LOCAL_QA: "true", INSTITUTIONAL_ENABLED: "true",
    INSTITUTIONAL_DATABASE: "TRABAJO_DATOS", INSTITUTIONAL_HOST: "127.0.0.1",
  };
  const policy = configuredLocalNotificationLots(env);
  for (const role of ROLES) {
    const permitted = role === "administrator";
    assert.deepEqual(policy.capabilities(role), { consult: permitted, download: permitted });
  }
  assert.equal(configuredLocalNotificationLots({ ...env, INSTITUTIONAL_HOST: "institutional.example" }), undefined);
  assert.equal(configuredLocalNotificationLots({ ...env, NODE_ENV: "production" }), undefined);
  assert.equal(configuredLocalNotificationLots({ ...env, NOTIFICATION_LOTS_LOCAL_QA: "false" }), undefined);
});

test("Production lots require the HTTPS MariaDB delivery contract and are administrator only", () => {
  const env = {
    NODE_ENV: "production", AUTH_PROVIDER: "mariadb", MARIADB_ENABLED: "true",
    APP_ORIGIN: "https://localhost:3105", INSTITUTIONAL_ENABLED: "true",
    INSTITUTIONAL_DATABASE: "TRABAJO_DATOS", NOTIFICATION_LOTS_ENABLED: "true",
  };
  const policy = configuredNotificationLots(env);
  for (const role of ROLES) {
    const permitted = role === "administrator";
    assert.deepEqual(policy.capabilities(role), { consult: permitted, download: permitted });
  }
  assert.equal(configuredNotificationLots({ ...env, APP_ORIGIN: "http://localhost:3105" }), undefined);
  assert.equal(configuredNotificationLots({ ...env, INSTITUTIONAL_TLS: "false" }), undefined);
  assert.equal(configuredNotificationLots({ ...env, NOTIFICATION_LOTS_ENABLED: "false", NOTIFICATION_LOTS_LOCAL_QA: "true" }), undefined);
});

test("Institutional lots in local development require an explicit opt-in and are administrator only", () => {
  const env = {
    NODE_ENV: "development", AUTH_PROVIDER: "mariadb-test", MARIADB_AUTH_TEST_ENABLED: "true",
    APP_ORIGIN: "http://127.0.0.1:3105", INSTITUTIONAL_ENABLED: "true",
    INSTITUTIONAL_DATABASE: "TRABAJO_DATOS", INSTITUTIONAL_HOST: "institutional.example",
    NOTIFICATION_LOTS_LOCAL_INSTITUTIONAL: "true",
  };
  const policy = configuredNotificationLots(env);
  for (const role of ROLES) {
    const permitted = role === "administrator";
    assert.deepEqual(policy.capabilities(role), { consult: permitted, download: permitted });
  }
  assert.equal(configuredNotificationLots({ ...env, NOTIFICATION_LOTS_LOCAL_INSTITUTIONAL: "false" }), undefined);
  assert.equal(configuredNotificationLots({ ...env, APP_ORIGIN: "http://example.invalid:3105" }), undefined);
  assert.equal(configuredNotificationLots({ ...env, INSTITUTIONAL_TLS: "false" }), undefined);
  assert.equal(configuredNotificationLots({ ...env, NODE_ENV: "test", NOTIFICATION_LOTS_LOCAL_QA: "true",
    INSTITUTIONAL_HOST: "127.0.0.1" }), undefined);
});

test("New administrator profiles enforce username, email and optional CI", () => {
  const input = {
    username: "qa_12345678901234567", role: "collaborator", firstName: "María-José",
    lastName: "D’Angelo", email: "ACCOUNT@example.test",
    temporalPassword: "Fresh invented phrase 29", confirmPassword: "Fresh invented phrase 29",
  };
  assert.equal(createInput(input).email, "account@example.test");
  assert.equal(createInput(input).ci, null);
  assert.equal(createInput({ ...input, ci: "01234567" }).ci, "01234567");
  assert.throws(() => createInput({ ...input, ci: "1.234.567-8" }), { code: "CI_INVALID" });
  assert.throws(() => createInput({ ...input, ci: "123456" }), { code: "CI_INVALID" });
  assert.throws(() => createInput({ ...input, username: input.username + "8" }), { code: "USERNAME_INVALID" });
  assert.throws(() => createInput({ ...input, email: "account@invalid" }), { code: "EMAIL_INVALID" });
  assert.throws(() => createInput({ ...input, firstName: "María123" }), { code: "NAME_INVALID" });
  assert.deepEqual(passwordIssues("Fresh invented phrase 290"), []);
  assert.deepEqual(passwordIssues("Fresh invented phrase 2900"), ["PASSWORD_TOO_LONG"]);
  assert.deepEqual(passwordIssues("123456789012"), ["PASSWORD_COMMON"]);
  assert.deepEqual(passwordIssues("x".repeat(24) + "😀"), []);
});

test("Only effective role edits revoke sessions and account removal is rejected", async () => {
  const userId = "92e097d0-85e9-4f10-af75-24f736fc73eb";
  const actor = {
    verified: true, userId, role: "administrator", enabled: true,
    mustChangePassword: false, expiresAt: Date.now() + 60000,
  };
  let current = {
    id: userId, username: "legacy.username.with.more.than20", role: "administrator",
    enabled: true, revision: 1, mustChangePassword: false,
  };
  const revoked = [];
  const repository = {
    async transaction(_actor, _target, operation) {
      return operation({
        principal: async () => actor,
        get: async () => current,
        put: async next => { current = next; },
        findUsername: async () => null,
        activeAdministrators: async () => 1,
        revokeSessions: async id => { revoked.push(id); },
        audit: async () => {},
      });
    },
    denied: async () => {},
  };
  const service = new AdminService(repository);
  const context = { requestId: "3ff5450d-0008-45aa-918c-49a00442b621" };
  const unchangedRole = await service.patch(actor, userId, {
    expectedRevision: 1, firstName: "María", username: current.username, role: current.role,
  }, context);
  assert.equal(unchangedRole.requiresLogin, false);
  assert.equal(unchangedRole.user.firstName, "María");
  assert.equal(unchangedRole.user.revision, 2);
  assert.deepEqual(revoked, []);
  const changedRole = await service.patch(actor, userId, { expectedRevision: 2, role: "collaborator" }, context);
  assert.equal(changedRole.requiresLogin, true);
  assert.deepEqual(revoked, [userId]);
  await assert.rejects(service.patch(actor, userId, { expectedRevision: 3, enabled: false }, context),
    { code: "VALIDATION" });
  assert.equal(current.enabled, true);
  const remove = await createAdminHttp(service)(new Request("http://localhost/api/admin/users/" + userId, {
    method: "DELETE",
  }), ["admin", "users", userId], actor);
  assert.equal(remove.status, 405);
  assert.equal(remove.headers.get("Allow"), "PATCH");
  assert.equal(current.revision, 3);
});

test("Legacy passwords longer than 25 characters still authenticate and can be replaced", async () => {
  const oldPassword = "A long historical QA credential";
  const newPassword = "Fresh invented phrase 29";
  const user = {
    id, username: "Legacy", role: "collaborator", enabled: true,
    mustChangePassword: false, passwordHash: await hashPassword(oldPassword),
  };
  let session;
  const store = {
    reserveAttempt: async () => "attempt",
    findUser: async canonical => canonical === "legacy" ? user : null,
    async issueSession(value, expectedHash) {
      assert.equal(expectedHash, user.passwordHash);
      session = value;
      return true;
    },
    sessionWithUser: async () => ({ user, session }),
    async changePassword(_tokenHash, expectedHash, replacementHash) {
      assert.equal(expectedHash, user.passwordHash);
      user.passwordHash = replacementHash;
      return true;
    },
  };
  const auth = await createMariaAuth(store);
  const login = await auth.login(user.username, oldPassword);
  assert.equal(login.user.id, id);
  await assert.rejects(auth.changePassword(login.token, oldPassword, oldPassword + "x", oldPassword + "x"),
    { code: "PASSWORD_TOO_LONG" });
  await auth.changePassword(login.token, oldPassword, newPassword, newPassword);
  assert.equal((await auth.login(user.username, newPassword)).user.id, id);
});
