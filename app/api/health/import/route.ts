import { NextResponse } from "next/server";
import { importDay, importSummary, linesFromColumns, parseHealthLines } from "@/lib/domain/health-import";
import { clientIp, rateLimit } from "@/lib/http/guard";
import { anonClient, hashImportKey, looksLikeImportKey, weighInId } from "@/lib/server/health-import";

export const maxDuration = 60;

const MAX_BYTES = 1_000_000;

/** Plain text, because the Shortcut shows the reply as it is. */
function reply(text: string, status = 200): NextResponse {
  return new NextResponse(text, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
}

/**
 * POST /api/health/import, called by the Apple Health Shortcut with
 *   Authorization: Bearer <import key from Settings>
 * and a JSON body {"lines": "W;<ISO time>;<value>;<unit>\n..."} (or the lines as plain text), or
 * the ready-made Shortcut's columns {"wd", "wv", "wu", "fd", "fv"} (dates, values, units).
 * Adds weigh-ins (weight, body fat, lean mass, BMI) and nothing else.
 */
export async function POST(req: Request) {
  try {
    rateLimit(`health-import:${clientIp(req)}`, 30, 60 * 60_000);
  } catch {
    return reply("Too many imports. Try again in an hour.", 429);
  }
  const key = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!looksLikeImportKey(key)) return reply("Missing or wrong import key. Copy it again from Temple, Settings, Apple Health.", 401);
  if (Number(req.headers.get("content-length") ?? "0") > MAX_BYTES) return reply("Too much data at once. Use a shorter date range.", 413);

  let text: string;
  try {
    const raw = await req.text();
    if (raw.length > MAX_BYTES) return reply("Too much data at once. Use a shorter date range.", 413);
    if ((req.headers.get("content-type") ?? "").includes("application/json")) {
      const body = JSON.parse(raw) as Record<string, unknown>;
      text = Array.isArray(body.lines) ? body.lines.map(String).join("\n") : typeof body.lines === "string" ? body.lines : linesFromColumns(body);
    } else {
      text = raw;
    }
  } catch {
    return reply("Could not read the data. Check the Shortcut's request body.", 400);
  }

  try {
    const hash = hashImportKey(key);
    const db = anonClient();
    const { data: context, error: ctxError } = await db.rpc("health_import_context", { p_hash: hash });
    if (ctxError) throw new Error("context_failed");
    const c = context as { user_id?: string; tz?: string; day_start_hour?: number } | null;
    if (!c?.user_id) return reply("This import key is not valid any more. Make a new one in Temple, Settings, Apple Health.", 401);
    const tz = c.tz ?? "UTC";
    const dayStart = typeof c.day_start_hour === "number" ? c.day_start_hour : 5;

    const { readings, skipped } = parseHealthLines(text);
    if (readings.length === 0) return reply(importSummary(0, 0, undefined, tz) + (skipped ? ` ${skipped} lines could not be read.` : ""));
    const rows = readings.map((r) => ({ id: weighInId(c.user_id!, r.at), occurred_at: r.at, logical_day: importDay(r.at, tz, dayStart), payload: r.payload }));
    const latest = readings[readings.length - 1];
    const { data: saved, error } = await db.rpc("health_import", { p_hash: hash, p_rows: rows, p_latest_kg: latest.payload.kg });
    if (error) throw new Error("import_failed");
    return reply(importSummary(typeof saved === "number" ? saved : 0, readings.length, latest, tz) + (skipped ? ` Skipped ${skipped} lines it could not use.` : ""));
  } catch (err) {
    console.error(JSON.stringify({ level: "error", route: "health.import", error: err instanceof Error ? err.message : "unknown" }));
    return reply("Temple could not save the weigh-ins just now. Try again in a minute.", 500);
  }
}
