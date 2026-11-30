import { assertReadAllowed, handleError, json } from "@/lib/http/guard";
import { requireUser } from "@/lib/supabase/server";

/**
 * GET /api/auth/session: is this phone still signed in? The app calls it on its own (never
 * alongside other requests) after a long pause or a 401, so the login is renewed once, and a
 * 401 here, asked twice, is the only thing that sends the app to the sign-in page.
 */
export async function GET(req: Request) {
  try {
    assertReadAllowed(req);
    await requireUser();
    return json({ signedIn: true });
  } catch (err) {
    return handleError(err, "auth.session");
  }
}
