import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";

/**
 * Import keys for the Apple Health Shortcut. The key is random (32 bytes), shown once, and
 * only its SHA-256 fingerprint is stored. The import runs as the anonymous role through two
 * database functions that accept the fingerprint (migration 0008): nothing else is reachable
 * with it, and no service key exists anywhere.
 */

const PREFIX = "tmpl_";
const KEY_RE = /^tmpl_[A-Za-z0-9_-]{43}$/;

export function newImportKey(): { key: string; hash: string } {
  const key = PREFIX + randomBytes(32).toString("base64url");
  return { key, hash: hashImportKey(key) };
}

export function hashImportKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

export function looksLikeImportKey(key: string | null | undefined): key is string {
  return typeof key === "string" && KEY_RE.test(key);
}

/** A stable id per person and minute, so a Shortcut that runs again updates, never doubles. */
export function weighInId(userId: string, at: string): string {
  const h = createHash("sha256").update(`temple|health|weigh_in|${userId}|${at}`).digest("hex");
  const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export function anonClient() {
  const { SUPABASE_URL, SUPABASE_ANON_KEY } = env();
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
}
