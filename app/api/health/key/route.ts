import { assertWriteAllowed, handleError, json } from "@/lib/http/guard";
import { newImportKey } from "@/lib/server/health-import";
import { requireUser } from "@/lib/supabase/server";

/** GET: whether an Apple Health import key exists, and when it was last used. */
export async function GET() {
  try {
    const ctx = await requireUser();
    const { data, error } = await ctx.supabase.rpc("import_key_status");
    if (error) throw new Error("key_status_failed");
    const row = (Array.isArray(data) ? data[0] : data) as { created_at?: string; last_used_at?: string | null; last_count?: number | null } | undefined;
    return json({ key: row?.created_at ? { created_at: row.created_at, last_used_at: row.last_used_at ?? null, last_count: row.last_count ?? null } : null });
  } catch (err) {
    return handleError(err, "health.key.get");
  }
}

/** POST: make a new key (replacing any old one). The key is returned once and never stored. */
export async function POST(req: Request) {
  try {
    assertWriteAllowed(req);
    const ctx = await requireUser();
    const { key, hash } = newImportKey();
    const { error } = await ctx.supabase.rpc("set_import_key", { p_hash: hash });
    if (error) throw new Error("key_create_failed");
    return json({ key });
  } catch (err) {
    return handleError(err, "health.key.post");
  }
}

/** DELETE: remove the key, so the Shortcut stops working. */
export async function DELETE(req: Request) {
  try {
    assertWriteAllowed(req);
    const ctx = await requireUser();
    const { error } = await ctx.supabase.rpc("revoke_import_key");
    if (error) throw new Error("key_revoke_failed");
    return json({ ok: true });
  } catch (err) {
    return handleError(err, "health.key.delete");
  }
}
