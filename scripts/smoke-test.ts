/**
 * Deployment smoke test (HTTP only, does not mutate data).
 *
 *   npm run smoke -- https://npc.example.com
 *   NPC_BASE_URL=http://127.0.0.1:3000 npm run smoke
 *
 * Checks public pages/redirects, security headers/CSP, same-origin protection
 * and judge endpoint auth. If NPC_SMOKE_USER + NPC_SMOKE_PASSWORD are set it
 * also logs in, opens /problems, /scoreboard and /admin, then logs out.
 * With Turnstile enabled the login step is skipped (solve the challenge in a
 * real browser instead).
 */
const rawBase = process.argv[2] ?? process.env.NPC_BASE_URL ?? "http://127.0.0.1:3000";
const base = rawBase.replace(/\/+$/, "");
let origin: string;
try {
  origin = new URL(base).origin;
} catch {
  console.error(`Invalid base URL: ${rawBase}`);
  process.exit(1);
}

let failures = 0;
function pass(label: string, detail = ""): void {
  console.log(`PASS: ${label}${detail ? ` (${detail})` : ""}`);
}
function fail(label: string, detail = ""): void {
  failures += 1;
  console.error(`FAIL: ${label}${detail ? ` — ${detail}` : ""}`);
}
function check(cond: boolean, label: string, detail = ""): void {
  if (cond) pass(label, detail);
  else fail(label, detail);
}

async function req(path: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(`${base}${path}`, { redirect: "manual", ...init });
  } catch (err) {
    throw new Error(`cannot reach ${base}${path}: ${(err as Error).message}`);
  }
}

try {
  // ---- public page + headers ----
  const loginRes = await req("/login");
  const loginHtml = await loginRes.text();
  check(loginRes.status === 200, "GET /login returns 200", `status=${loginRes.status}`);
  check(loginHtml.includes("เข้าสู่ระบบ"), "login page renders Thai UI");
  check(
    loginRes.headers.get("x-content-type-options") === "nosniff",
    "X-Content-Type-Options: nosniff",
  );
  check(loginRes.headers.get("x-frame-options") === "DENY", "X-Frame-Options: DENY");
  const csp = loginRes.headers.get("content-security-policy") ?? "";
  if (process.env.NPC_SMOKE_SKIP_CSP === "true") {
    if (csp) pass("CSP header present");
    else console.log("SKIP: CSP header check disabled by NPC_SMOKE_SKIP_CSP=true");
  } else {
    check(
      csp.includes("default-src 'self'") && csp.includes("frame-ancestors 'none'"),
      "production CSP header present",
    );
  }

  // ---- auth gating ----
  const problemsRes = await req("/problems");
  check(
    [302, 303, 307, 308].includes(problemsRes.status),
    "GET /problems redirects when logged out",
    `status=${problemsRes.status}`,
  );
  const problemsLocation = problemsRes.headers.get("location") ?? "";
  check(
    /^(?:\/|https?:\/\/[^/]+\/)login(?:[?#]|$)/.test(
      problemsLocation.replace(origin, ""),
    ) || problemsLocation.includes("/login"),
    "redirect target is /login",
    problemsLocation,
  );

  const subApi = await req("/api/submissions/1");
  check(subApi.status === 401, "GET /api/submissions/1 requires login", `status=${subApi.status}`);

  const judgeClaim = await req("/api/judge/claim", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ workerId: "smoke", leaseSeconds: 90 }),
  });
  check(
    judgeClaim.status === 401,
    "POST /api/judge/claim rejects missing JUDGE_TOKEN",
    `status=${judgeClaim.status}`,
  );

  const sameOriginSubmit = await req("/api/submissions", {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ problemId: 1, language: "python3", source: "print(1)" }),
  });
  check(
    sameOriginSubmit.status === 401,
    "POST /api/submissions with same-origin but no session is 401",
    `status=${sameOriginSubmit.status}`,
  );

  const crossOrigin = await req("/api/submissions", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://evil.example" },
    body: JSON.stringify({ problemId: 1, language: "python3", source: "print(1)" }),
  });
  check(
    crossOrigin.status === 403,
    "cross-origin POST /api/submissions is rejected (403)",
    `status=${crossOrigin.status}`,
  );

  // ---- optional authenticated checks ----
  const username = process.env.NPC_SMOKE_USER;
  const password = process.env.NPC_SMOKE_PASSWORD;
  if (!username || !password) {
    console.log("SKIP: authenticated checks (set NPC_SMOKE_USER and NPC_SMOKE_PASSWORD)");
  } else {
    const login = await req("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({ username, password }),
    });
    const loginBody = (await login.json().catch(() => ({}))) as {
      role?: string;
      error?: string;
    };
    if (login.status === 403 && /ยืนยันตัวตน|Cloudflare/.test(loginBody.error ?? "")) {
      console.log("SKIP: authenticated checks (Turnstile is enabled; verify login in a browser)");
    } else if (login.status !== 200) {
      fail("login with NPC_SMOKE_USER", `status=${login.status} ${loginBody.error ?? ""}`);
    } else {
      pass("login succeeds", `role=${loginBody.role ?? "?"}`);
      const rawSetCookie =
        (login.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.() ??
        [login.headers.get("set-cookie") ?? ""];
      const token = /(?:^|[;,]\s*)npc_session=([^;]+)/.exec(rawSetCookie.join("; "))?.[1];
      if (!token) {
        fail("session cookie set");
      } else {
        pass("session cookie set");
        const cookie = `npc_session=${token}`;

        const problemsAuthed = await req("/problems", { headers: { cookie } });
        check(
          problemsAuthed.status === 200,
          "GET /problems returns 200 after login",
          `status=${problemsAuthed.status}`,
        );
        const scoreboard = await req("/scoreboard", { headers: { cookie } });
        check(
          scoreboard.status === 200,
          "GET /scoreboard returns 200 after login",
          `status=${scoreboard.status}`,
        );
        const admin = await req("/admin", { headers: { cookie } });
        const adminHtml = await admin.text();
        check(admin.status === 200, "GET /admin returns 200 after login", `status=${admin.status}`);
        if (loginBody.role === "admin") {
          check(
            adminHtml.includes("บันทึกการจัดการล่าสุด"),
            "admin page shows management panel and audit log",
          );
        } else {
          check(
            adminHtml.includes("สำหรับแอดมินเท่านั้น"),
            "contestant cannot use admin page",
          );
        }

        const logout = await req("/api/auth/logout", {
          method: "POST",
          headers: { cookie, origin },
        });
        check(logout.status === 200, "logout returns 200", `status=${logout.status}`);
        const afterLogout = await req("/problems", { headers: { cookie } });
        check(
          [302, 303, 307, 308].includes(afterLogout.status),
          "old session is rejected after logout",
          `status=${afterLogout.status}`,
        );
      }
    }
  }
} catch (err) {
  fail("smoke test aborted", (err as Error).message);
}

if (failures > 0) {
  console.error(`\nSmoke test failed: ${failures} check(s) failed.`);
  process.exit(1);
}
console.log("\nSmoke test passed.");

export {};
