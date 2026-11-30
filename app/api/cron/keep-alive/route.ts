import { env } from "@/lib/env";
import { json } from "@/lib/http/guard";

/**
 * GET /api/cron/keep-alive, called once a day by Vercel Cron (vercel.json).
 *
 * Supabase pauses a free project after 7 days without requests. A paused project drops out
 * of DNS, so after a trip or a break the app could not sign in, sync or read photos. One
 * tiny request a day keeps the project awake. It runs as the anonymous role, which can read
 * nothing (row-level security and revoked grants), so it touches no personal data.
 */
export async function GET(req: Request) {
  const { SUPABASE_URL, SUPABASE_ANON_KEY, CRON_SECRET } = env();
  const fromCron = CRON_SECRET
    ? req.headers.get("authorization") === `Bearer ${CRON_SECRET}`
    : (req.headers.get("user-agent") ?? "").startsWith("vercel-cron/");
  if (!fromCron) return json({ error: "Forbidden" }, 403);
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/media?select=id&limit=1`, {
      headers: { apikey: SUPABASE_ANON_KEY, authorization: `Bearer ${SUPABASE_ANON_KEY}` },
      signal: AbortSignal.timeout(20_000),
      redirect: "error",
      cache: "no-store",
    });
    // Any answer from the database (even "permission denied") counts as activity.
    const reached = res.status < 500;
    if (!reached) console.error(JSON.stringify({ level: "warn", task: "keep_alive", status: res.status }));
    return json({ ok: reached }, reached ? 200 : 502);
  } catch {
    console.error(JSON.stringify({ level: "warn", task: "keep_alive", reason: "unreachable" }));
    return json({ ok: false }, 502);
  }
}
