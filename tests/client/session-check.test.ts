import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * When the app wakes after a long pause, a 401 must not send the phone to the sign-in page
 * unless the session check says so twice. A slow link is "try again", never "signed out".
 */

type Reply = number | "network";
let sessionReplies: Reply[] = [];
let dataReplies: Reply[] = [];
const calls: string[] = [];
let unauthorized = 0;

function respond(r: Reply | undefined): Response {
  if (r === undefined) throw new Error("no reply scripted");
  if (r === "network") throw new TypeError("Load failed");
  return new Response(JSON.stringify(r === 200 ? { ok: true } : { error: "x" }), { status: r, headers: { "content-type": "application/json" } });
}

beforeEach(() => {
  vi.resetModules();
  sessionReplies = [];
  dataReplies = [];
  calls.length = 0;
  unauthorized = 0;
  const win = new EventTarget();
  win.addEventListener("temple:unauthorized", () => (unauthorized += 1));
  vi.stubGlobal("window", win);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) => {
      calls.push(path);
      if (path === "/api/auth/session") return respond(sessionReplies.shift());
      return respond(dataReplies.shift());
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function load() {
  return import("@/lib/client/api");
}

describe("401 handling", () => {
  it("checks the session and retries quietly when it is still good", async () => {
    const { apiGet } = await load();
    dataReplies = [401, 200];
    sessionReplies = [200];
    await expect(apiGet("/api/today")).resolves.toEqual({ ok: true });
    expect(calls).toEqual(["/api/today", "/api/auth/session", "/api/today"]);
    expect(unauthorized).toBe(0);
  });

  it("goes to sign-in only after two session checks say signed out", async () => {
    vi.useFakeTimers();
    const { apiGet } = await load();
    dataReplies = [401];
    sessionReplies = [401, 401];
    const done = expect(apiGet("/api/today")).rejects.toMatchObject({ status: 401 });
    await vi.advanceTimersByTimeAsync(2_000);
    await done;
    expect(calls).toEqual(["/api/today", "/api/auth/session", "/api/auth/session"]);
    expect(unauthorized).toBe(1);
  });

  it("treats an unreachable server as try again, not signed out", async () => {
    const { apiGet } = await load();
    dataReplies = [401];
    sessionReplies = ["network"];
    await expect(apiGet("/api/today")).rejects.toMatchObject({ status: 503 });
    expect(unauthorized).toBe(0);
  });

  it("a 503 from the session check is not a sign-out either", async () => {
    const { apiGet } = await load();
    dataReplies = [401];
    sessionReplies = [503];
    await expect(apiGet("/api/today")).rejects.toMatchObject({ status: 503 });
    expect(unauthorized).toBe(0);
  });

  it("sign-in itself is never retried or checked", async () => {
    const { apiSend } = await load();
    dataReplies = [401];
    await expect(apiSend("POST", "/api/auth/sign-in", { email: "a@example.com", password: "x" })).rejects.toMatchObject({ status: 401 });
    expect(calls).toEqual(["/api/auth/sign-in"]);
  });
});

describe("after a long pause", () => {
  it("renews once, alone, before the requests that were waiting", async () => {
    vi.useFakeTimers();
    const { apiGet } = await load();
    dataReplies = [200];
    await apiGet("/api/today");
    vi.setSystemTime(Date.now() + 50 * 60_000);
    calls.length = 0;
    dataReplies = [200, 200, 200];
    sessionReplies = [200];
    await Promise.all([apiGet("/api/today"), apiGet("/api/insights"), apiGet("/api/memory")]);
    expect(calls[0]).toBe("/api/auth/session");
    expect(calls.filter((c) => c === "/api/auth/session")).toHaveLength(1);
    expect(calls).toHaveLength(4);
  });

  it("does not check first when the app was used recently", async () => {
    const { apiGet } = await load();
    dataReplies = [200, 200];
    await apiGet("/api/today");
    await apiGet("/api/today");
    expect(calls).toEqual(["/api/today", "/api/today"]);
  });
});
