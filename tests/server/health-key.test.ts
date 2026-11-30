import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

vi.mock("server-only", () => ({}));
const { hashImportKey, looksLikeImportKey, newImportKey, weighInId } = await import("@/lib/server/health-import");

describe("Apple Health import keys", () => {
  it("makes long random keys and stores only a fingerprint", () => {
    const a = newImportKey();
    const b = newImportKey();
    expect(looksLikeImportKey(a.key)).toBe(true);
    expect(a.key).not.toBe(b.key);
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.hash).toBe(hashImportKey(a.key));
    expect(a.hash).not.toContain(a.key.slice(5, 15));
  });

  it("rejects anything that is not a key", () => {
    for (const k of ["", "Bearer x", "tmpl_short", `tmpl_${"a".repeat(42)}!`, null]) expect(looksLikeImportKey(k)).toBe(false);
  });

  it("gives each weigh-in a stable, valid id per person and minute", () => {
    const id = weighInId("user-1", "2026-11-30T02:11:00.000Z");
    expect(z.uuid().safeParse(id).success).toBe(true);
    expect(weighInId("user-1", "2026-11-30T02:11:00.000Z")).toBe(id);
    expect(weighInId("user-2", "2026-11-30T02:11:00.000Z")).not.toBe(id);
    expect(weighInId("user-1", "2026-11-30T02:12:00.000Z")).not.toBe(id);
  });
});
