"use client";

/** Same-origin fetch with the app's CSRF header. Never sends credentials elsewhere. */

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

const HEADERS = { "x-temple-client": "1" };

/** Fired when the session has expired; the app shell routes to /login. */
export const UNAUTHORIZED_EVENT = "temple:unauthorized";

async function handle<T>(res: Response): Promise<T> {
  if (res.status === 401) {
    if (typeof window !== "undefined") window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    throw new ApiError(401, "Not signed in");
  }
  // A Wi-Fi login page or proxy answers with HTML: that is not the server saying yes.
  if (!(res.headers.get("content-type") ?? "").includes("application/json")) {
    throw new ApiError(res.ok ? 502 : res.status, res.status >= 500 ? "The server is not answering" : "Unexpected response");
  }
  const body = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) throw new ApiError(res.status, body.error ?? "Request failed");
  return body;
}

/**
 * Session checks. The login token lasts about an hour; after that the server renews it on
 * the next request. When the app wakes, many requests used to renew at once, and one
 * refused renewal sent the phone to the sign-in page while the session was still good.
 * Now: after a long pause the app renews once, alone, before anything else is sent; and a
 * 401 is only believed after the session check says so twice.
 */
type SessionState = "in" | "out" | "unknown";

/** Shorter than the token's hour, so the renewal after a pause happens in the check. */
const RENEW_AFTER_MS = 45 * 60_000;
let lastOkAt = 0;
let checking: Promise<SessionState> | null = null;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function askSession(): Promise<SessionState> {
  try {
    const res = await fetch("/api/auth/session", { headers: HEADERS, credentials: "same-origin", cache: "no-store", signal: timeout(20_000) });
    if (res.ok) return "in";
    return res.status === 401 ? "out" : "unknown";
  } catch {
    return "unknown";
  }
}

/** One check at a time; everyone waiting shares it. "out" only after two answers 1.5 s apart. */
export function checkSession(): Promise<SessionState> {
  checking ??= (async () => {
    try {
      let state = await askSession();
      if (state === "out") {
        await wait(1_500);
        state = await askSession();
      }
      if (state === "in") lastOkAt = Date.now();
      return state;
    } finally {
      checking = null;
    }
  })();
  return checking;
}

const isAuthPath = (path: string) => path.startsWith("/api/auth/");

async function send<T>(path: string, make: () => Promise<Response>): Promise<T> {
  if (!isAuthPath(path)) {
    if (checking) await checking;
    else if (lastOkAt > 0 && Date.now() - lastOkAt > RENEW_AFTER_MS) await checkSession();
  }
  let res = await make();
  if (res.status === 401 && !isAuthPath(path)) {
    const state = await checkSession();
    if (state === "unknown") throw new ApiError(503, "Could not reach the server");
    if (state === "in") res = await make();
  }
  if (res.ok) lastOkAt = Date.now();
  return handle<T>(res);
}

/** A request that hangs must not block the sync queue forever. */
function timeout(ms: number): AbortSignal | undefined {
  return typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(ms) : undefined;
}

export async function apiGet<T>(path: string): Promise<T> {
  return send<T>(path, () => fetch(path, { headers: HEADERS, credentials: "same-origin", cache: "no-store", signal: timeout(25_000) }));
}

export async function apiSend<T>(method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
  return send<T>(path, () =>
    fetch(path, {
      method,
      headers: { ...HEADERS, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: "same-origin",
      signal: timeout(30_000),
    }),
  );
}

export async function apiUpload<T>(path: string, form: FormData): Promise<T> {
  return send<T>(path, () => fetch(path, { method: "POST", headers: HEADERS, body: form, credentials: "same-origin", signal: timeout(90_000) }));
}
