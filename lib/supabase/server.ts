import "server-only";
import { createServerClient } from "@supabase/ssr";
import { isAuthRetryableFetchError, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { env, isAllowedEmail } from "@/lib/env";
import { isSessionRemoval, SESSION_COOKIE_OPTIONS, sessionCookieOptions, sessionIsFresh } from "./cookie-options";

/**
 * Supabase is only ever called from the server. The browser never sees a Supabase
 * key or token: the session lives in HttpOnly cookies, and every query runs as the
 * signed-in user, so row-level security applies to all of them.
 */

type ServerClientOptions = {
  /**
   * Data requests pass true. When a token renewal fails there (Supabase refused it, or the
   * link to Supabase dropped), the auth library deletes every session cookie. Several data
   * requests renew at once when the app wakes, so one refused renewal used to sign the phone
   * out while the session was still good. With this on, a write that only deletes is
   * skipped: the request still answers 401, the app checks once more, and only page loads
   * (proxy.ts) and sign-out ever clear the cookies.
   */
  keepSessionOnFailedRefresh?: boolean;
};

export async function supabaseServer(opts: ServerClientOptions = {}): Promise<SupabaseClient> {
  const store = await cookies();
  const { SUPABASE_URL, SUPABASE_ANON_KEY } = env();
  return createServerClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    cookieOptions: SESSION_COOKIE_OPTIONS,
    cookies: {
      getAll: () => store.getAll(),
      setAll: (toSet) => {
        // A renewal writes the new session (with values); only a session removal is all blanks.
        if (opts.keepSessionOnFailedRefresh && isSessionRemoval(toSet)) return;
        try {
          for (const { name, value, options } of toSet) {
            store.set(name, value, sessionCookieOptions(options));
          }
        } catch {
          // Called from a Server Component, where cookies are read-only. The proxy
          // refreshes the session on navigation, so this is safe to ignore.
        }
      },
    },
  });
}

export type AuthedContext = { supabase: SupabaseClient; userId: string };

export class AuthError extends Error {
  constructor() {
    super("Not signed in");
  }
}

/** Supabase could not be reached to check the session: not a sign-out, so try again later. */
export class AuthUnavailableError extends Error {
  constructor() {
    super("Sign-in check unavailable");
  }
}

/** Verifies the session (JWT checked by Supabase) and the allowed-email list. */
export async function requireUser(): Promise<AuthedContext> {
  const supabase = await supabaseServer({ keepSessionOnFailedRefresh: true });
  const { data, error } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (error && isAuthRetryableFetchError(error)) throw new AuthUnavailableError();
  if (error || !claims?.sub) throw new AuthError();
  const email = typeof claims.email === "string" ? claims.email : null;
  if (!isAllowedEmail(email)) throw new AuthError();
  // Refresh tokens never expire on the free plan, so cap a session at 90 days from sign-in.
  if (!sessionIsFresh(claims)) throw new AuthError();
  return { supabase, userId: claims.sub };
}
