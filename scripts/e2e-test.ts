import { setTimeout as sleep } from "node:timers/promises";
import { createPool } from "./_env";

/**
 * End-to-end judge check against a running web server + judge worker + seeded
 * demo problem (sample-a-plus-b). Used by CI and local verification.
 *
 *   COOKIE_SECURE=false NPC_SANDBOX=direct npm run e2e
 *
 * Needs DATABASE_URL (or local .env) to look up the sample problem id, and
 * contestant demo/demo12345 unless NPC_E2E_USER / NPC_E2E_PASSWORD override.
 */
const base = (process.env.NPC_BASE_URL ?? "http://127.0.0.1:3000").replace(/\/+$/, "");
const origin = new URL(base).origin;
const username = process.env.NPC_E2E_USER ?? "demo";
const password = process.env.NPC_E2E_PASSWORD ?? "demo12345";
const adminUsername = process.env.NPC_E2E_ADMIN_USER ?? "admin";
const adminPassword = process.env.NPC_E2E_ADMIN_PASSWORD ?? "admin12345";

let failures = 0;
function check(cond: boolean, label: string, detail = ""): void {
  if (cond) console.log(`PASS: ${label}${detail ? ` (${detail})` : ""}`);
  else {
    failures += 1;
    console.error(`FAIL: ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

const pool = createPool();
let problemId: number;
let adminId: number;
try {
  const res = await pool.query<{ problem_id: string | null; admin_id: string | null }>(
    `SELECT (SELECT id FROM problems WHERE slug = $1) AS problem_id,
            (SELECT id FROM users WHERE username = $2) AS admin_id`,
    ["sample-a-plus-b", adminUsername],
  );
  const row = res.rows[0];
  if (!row?.problem_id) {
    console.error('Problem "sample-a-plus-b" not found — run db:migrate + db:seed first.');
    process.exit(1);
  }
  if (!row.admin_id) {
    console.error(`Admin user "${adminUsername}" not found — run db:seed or set NPC_E2E_ADMIN_USER.`);
    process.exit(1);
  }
  problemId = Number(row.problem_id);
  adminId = Number(row.admin_id);
} finally {
  await pool.end();
}

async function http(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${base}${path}`, { ...init, signal: AbortSignal.timeout(20_000) });
}

async function waitFor<T>(
  label: string,
  load: () => Promise<T>,
  done: (value: T) => boolean,
  timeoutMs = 60_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last!: T;
  while (Date.now() < deadline) {
    last = await load();
    if (done(last)) return last;
    await sleep(400);
  }
  throw new Error(`${label} timed out; last=${JSON.stringify(last)}`);
}

interface LoginResult {
  status: number;
  cookie: string | null;
  role?: string;
  error?: string;
}

async function loginRequest(loginUsername: string, loginPassword: string): Promise<LoginResult> {
  const res = await http("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ username: loginUsername, password: loginPassword }),
  });
  const body = (await res.json().catch(() => ({}))) as { role?: string; error?: string };
  const rawSetCookie =
    (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.() ??
    [res.headers.get("set-cookie") ?? ""];
  const token = /(?:^|[;,]\s*)npc_session=([^;]+)/.exec(rawSetCookie.join("; "))?.[1];
  return {
    status: res.status,
    cookie: token ? `npc_session=${token}` : null,
    role: body.role,
    error: body.error,
  };
}

const SOURCE = "a, b = map(int, input().split())\nprint(a + b)\n";

const demoLogin = await loginRequest(username, password);
if (demoLogin.status !== 200 || !demoLogin.cookie) {
  console.error(`Login failed (${demoLogin.status}): ${demoLogin.error ?? ""}`);
  process.exit(1);
}
const cookie = demoLogin.cookie;

// ---- trial code run ----
const runCreate = await http("/api/runs", {
  method: "POST",
  headers: { "content-type": "application/json", cookie, origin },
  body: JSON.stringify({ problemId, language: "python3", source: SOURCE, input: "2 3\n" }),
});
const runCreated = (await runCreate.json().catch(() => ({}))) as { id?: number; error?: string };
check(runCreate.status === 201 && Number.isInteger(runCreated.id), "create trial run", `status=${runCreate.status}`);
if (!runCreated.id) {
  failures += 1;
} else {
  interface RunResponse {
    status: string;
    errorMessage: string | null;
    result: {
      verdict: string;
      stdout: string;
      stderr: string;
      timeMs: number;
      memoryKb: number;
      compileOutput: string | null;
    } | null;
  }
  const run = await waitFor(
    "trial run",
    async () =>
      (await (
        await http(`/api/runs/${runCreated.id}`, { headers: { cookie } })
      ).json()) as RunResponse,
    (r) => r.status === "done" || r.status === "error",
  );
  check(run.status === "done" && run.result?.verdict === "OK", "trial run verdict OK", JSON.stringify(run.result));
  check(
    (run.result?.stdout ?? "").replace(/\r\n/g, "\n").trim() === "5",
    "trial run stdout matches custom input",
    JSON.stringify(run.result?.stdout),
  );
  check(
    typeof run.result?.timeMs === "number" && Number.isFinite(run.result.timeMs),
    "trial run reports timing",
  );
}

// ---- submission judged against all subtasks ----
const subCreate = await http("/api/submissions", {
  method: "POST",
  headers: { "content-type": "application/json", cookie, origin },
  body: JSON.stringify({ problemId, language: "python3", source: SOURCE }),
});
const subCreated = (await subCreate.json().catch(() => ({}))) as { id?: number; error?: string };
check(
  subCreate.status === 201 && Number.isInteger(subCreated.id),
  "create submission",
  `status=${subCreate.status}${subCreated.error ? ` ${subCreated.error}` : ""}`,
);
if (!subCreated.id) {
  failures += 1;
} else {
  interface SubmissionResponse {
    submission: {
      status: string;
      verdict: string | null;
      score: number;
      maxScore: number;
      compileOutput: string | null;
    };
    subtasks: Array<{ key: string; passed: boolean; points: number; maxPoints: number }>;
    tests: Array<{ key: string; verdict: string; message: string | null }>;
  }
  const sub = await waitFor(
    "submission",
    async () =>
      (await (
        await http(`/api/submissions/${subCreated.id}`, { headers: { cookie } })
      ).json()) as SubmissionResponse,
    (s) => s.submission.status === "done" || s.submission.status === "error",
  );
  check(
    sub.submission.status === "done" && sub.submission.verdict === "AC",
    "submission judged AC",
    `verdict=${sub.submission.verdict} status=${sub.submission.status}`,
  );
  check(
    sub.submission.score === 100 && sub.submission.maxScore === 100,
    "submission score is 100/100",
    `${sub.submission.score}/${sub.submission.maxScore}`,
  );
  check(
    sub.subtasks.length === 2 &&
      sub.subtasks.every((s) => s.passed) &&
      sub.subtasks.reduce((sum, s) => sum + s.points, 0) === 100,
    "both subtasks passed with full points",
    sub.subtasks.map((s) => `${s.key}:${s.points}`).join(","),
  );
  check(
    sub.tests.length === 6 && sub.tests.every((t) => t.verdict === "AC"),
    "all 6 tests have AC results",
    `tests=${sub.tests.length}`,
  );
}

// ---- logout invalidates the session ----
const logout = await http("/api/auth/logout", {
  method: "POST",
  headers: { cookie, origin },
});
check(logout.status === 200, "logout returns 200");
const afterLogout = await http("/api/submissions/1", { headers: { cookie } });
check(afterLogout.status === 401, "old session rejected after logout", `status=${afterLogout.status}`);

// ---- admin user management + audit log ----
async function adminPatch(
  adminCookie: string,
  userId: number,
  body: Record<string, unknown>,
): Promise<Response> {
  return http(`/api/admin/users/${userId}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", cookie: adminCookie, origin },
    body: JSON.stringify(body),
  });
}

const adminLogin = await loginRequest(adminUsername, adminPassword);
check(
  adminLogin.status === 200 && adminLogin.role === "admin" && !!adminLogin.cookie,
  "admin login succeeds",
  `status=${adminLogin.status}`,
);
if (adminLogin.cookie) {
  const adminCookie = adminLogin.cookie;
  const testUsername = `verify_${Date.now().toString(36)}`;
  const password1 = "verify-pass-1";
  const password2 = "verify-pass-2";

  const createUser = await http("/api/admin/users", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: adminCookie, origin },
    body: JSON.stringify({
      username: testUsername,
      displayName: "Verify User",
      password: password1,
      role: "contestant",
    }),
  });
  const created = (await createUser.json().catch(() => ({}))) as { id?: number; error?: string };
  check(
    createUser.status === 201 && Number.isInteger(created.id),
    "admin creates a contestant account",
    `status=${createUser.status}${created.error ? ` ${created.error}` : ""}`,
  );

  if (created.id) {
    const testUserId = created.id;
    const firstLogin = await loginRequest(testUsername, password1);
    check(firstLogin.status === 200 && !!firstLogin.cookie, "new user can log in");

    const disableRes = await adminPatch(adminCookie, testUserId, { action: "disable" });
    check(disableRes.status === 200, "admin disables user", `status=${disableRes.status}`);
    if (firstLogin.cookie) {
      const stale = await http("/api/submissions/1", {
        headers: { cookie: firstLogin.cookie },
      });
      check(stale.status === 401, "disabling user invalidates existing session", `status=${stale.status}`);
    }
    const disabledLogin = await loginRequest(testUsername, password1);
    check(
      disabledLogin.status === 403 && /ระงับ/.test(disabledLogin.error ?? ""),
      "disabled user cannot log in",
      `status=${disabledLogin.status}`,
    );

    const selfDisable = await adminPatch(adminCookie, adminId, { action: "disable" });
    check(selfDisable.status === 400, "admin cannot disable own account", `status=${selfDisable.status}`);

    const enableRes = await adminPatch(adminCookie, testUserId, { action: "enable" });
    check(enableRes.status === 200, "admin re-enables user", `status=${enableRes.status}`);
    const enabledLogin = await loginRequest(testUsername, password1);
    check(enabledLogin.status === 200 && !!enabledLogin.cookie, "re-enabled user can log in");

    const resetRes = await adminPatch(adminCookie, testUserId, {
      action: "reset-password",
      password: password2,
    });
    check(resetRes.status === 200, "admin resets user password", `status=${resetRes.status}`);
    if (enabledLogin.cookie) {
      const stale = await http("/api/submissions/1", {
        headers: { cookie: enabledLogin.cookie },
      });
      check(stale.status === 401, "password reset invalidates existing session", `status=${stale.status}`);
    }
    const oldPasswordLogin = await loginRequest(testUsername, password1);
    check(oldPasswordLogin.status === 401, "old password rejected after reset", `status=${oldPasswordLogin.status}`);
    const newPasswordLogin = await loginRequest(testUsername, password2);
    check(newPasswordLogin.status === 200, "new password works after reset", `status=${newPasswordLogin.status}`);

    const auditPool = createPool();
    try {
      const audit = await auditPool.query<{ action: string }>(
        `SELECT action FROM admin_audit_log
         WHERE actor_user_id = $1 AND target_id = $2
         ORDER BY id ASC`,
        [adminId, String(testUserId)],
      );
      const actions = new Set(audit.rows.map((r) => r.action));
      for (const expected of [
        "user.create",
        "user.disable",
        "user.enable",
        "user.reset_password",
      ]) {
        check(actions.has(expected), `audit log records ${expected}`);
      }
      await auditPool.query("DELETE FROM users WHERE id = $1", [testUserId]);
    } finally {
      await auditPool.end();
    }
  }
}

if (failures > 0) {
  console.error(`\nE2E test failed: ${failures} check(s) failed.`);
  process.exit(1);
}
console.log("\nE2E test passed.");
