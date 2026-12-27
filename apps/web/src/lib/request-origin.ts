const ALLOWED_FETCH_SITES = new Set(["same-origin", "same-site", "none"]);

function hostList(value: string | null): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * CSRF defense-in-depth for cookie-authenticated, state-changing routes.
 * Rejects browser requests whose Origin/Sec-Fetch-Site does not match this
 * host (on top of SameSite=Lax cookies). Non-browser clients (curl, tests,
 * server-to-server) that omit Origin are allowed.
 */
export function isSameOriginRequest(req: Pick<Request, "headers">): boolean {
  const origin = req.headers.get("origin");
  if (origin === null) {
    const site = req.headers.get("sec-fetch-site");
    return !site || ALLOWED_FETCH_SITES.has(site.toLowerCase());
  }
  let originHost: string;
  try {
    const url = new URL(origin);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    originHost = url.host.toLowerCase();
  } catch {
    return false;
  }
  const hosts = [
    ...hostList(req.headers.get("x-forwarded-host")),
    ...hostList(req.headers.get("host")),
  ];
  return hosts.includes(originHost);
}
