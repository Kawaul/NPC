import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { SESSION_TTL_SECONDS, type Role } from "@npc/shared";
import { hashToken, newSessionToken } from "@npc/shared/crypto";
import { getPool } from "./db";

export const SESSION_COOKIE = "npc_session";

export interface SessionUser {
  id: number;
  username: string;
  displayName: string;
  role: Role;
}

export function secureCookies(): boolean {
  // Secure cookies require HTTPS. Set COOKIE_SECURE=false only for local
  // production builds served over plain http://localhost.
  return process.env.NODE_ENV === "production" && process.env.COOKIE_SECURE !== "false";
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const { rows } = await getPool().query(
    `SELECT u.id, u.username, u.display_name, u.role
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now() AND u.disabled_at IS NULL`,
    [hashToken(token)],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    id: Number(row.id),
    username: row.username as string,
    displayName: row.display_name as string,
    role: row.role as Role,
  };
}

export async function requireAdmin(): Promise<SessionUser | null> {
  const user = await getSessionUser();
  return user && user.role === "admin" ? user : null;
}

export function setSessionCookie(res: NextResponse, token: string, expiresAt: Date): void {
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: secureCookies(),
    path: "/",
    expires: expiresAt,
  });
}

export function clearSessionCookie(res: NextResponse): void {
  res.cookies.set(SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: secureCookies(),
    path: "/",
    maxAge: 0,
  });
}

export async function createSession(userId: number): Promise<{ token: string; expiresAt: Date }> {
  const token = newSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);
  await getPool().query(
    "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)",
    [hashToken(token), userId, expiresAt],
  );
  return { token, expiresAt };
}
