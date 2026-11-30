import { describe, expect, it } from "vitest";
import { bodyForPrompt, bodyReadings, bodyTrend } from "@/lib/domain/body-trend";
import { importDay, importSummary, parseHealthLines } from "@/lib/domain/health-import";
import type { StoredEvent } from "@/lib/domain/events";

const TZ = "Asia/Kolkata";

function weighIn(day: string, kg: number, fat?: number, hour = "07:30"): StoredEvent {
  const at = new Date(`${day}T${hour}:00+05:30`).toISOString();
  return {
    id: `${day}-${hour}`,
    kind: "weigh_in",
    occurred_at: at,
    logical_day: day,
    source: "health",
    payload: { kg, ...(fat !== undefined ? { body_fat_pct: fat } : {}) },
    meta: {},
    created_at: at,
    updated_at: at,
  } as unknown as StoredEvent;
}

describe("body trend", () => {
  it("says a six-month gain out loud, with exact numbers and body fat", () => {
    const events = [weighIn("2026-06-01", 72.0, 24.1), weighIn("2026-09-01", 75.1, 25.6), weighIn("2026-10-31", 77.4, 26.8), weighIn("2026-11-30", 78.2, 27.3)];
    const t = bodyTrend(bodyReadings(events), "2026-11-30")!;
    expect(t.latest.kg).toBe(78.2);
    expect(t.changes.find((c) => c.days === 180)).toMatchObject({ fromDay: "2026-06-01", kg: 6.2, fat: 3.2 });
    expect(t.changes.find((c) => c.days === 30)).toMatchObject({ fromDay: "2026-10-31", kg: 0.8 });
    expect(t.notable).toBe("Weight up 6.2 kg in 6 months, from 72 kg in June to 78.2 kg. Body fat 24.1% to 27.3%.");
    expect(bodyForPrompt(t)).toContain("Over 180 days (since 2026-06-01): +6.2 kg, body fat +3.2 points");
  });

  it("stays quiet about small drifts", () => {
    const events = [weighIn("2026-06-01", 72.0), weighIn("2026-09-01", 72.8), weighIn("2026-11-30", 73.1)];
    expect(bodyTrend(bodyReadings(events), "2026-11-30")!.notable).toBeNull();
  });

  it("uses a shorter window when there is no reading six months back", () => {
    const events = [weighIn("2026-09-01", 75.0), weighIn("2026-11-30", 77.5)];
    expect(bodyTrend(bodyReadings(events), "2026-11-30")!.notable).toBe("Weight up 2.5 kg in 3 months, from 75 kg in September to 77.5 kg.");
  });

  it("says nothing when the last weigh-in is old", () => {
    expect(bodyTrend(bodyReadings([weighIn("2026-08-01", 70)]), "2026-11-30")).toBeNull();
    expect(bodyTrend([], "2026-11-30")).toBeNull();
  });

  it("keeps the first weigh-in of a day", () => {
    const r = bodyReadings([weighIn("2026-11-30", 78.9, undefined, "21:00"), weighIn("2026-11-30", 78.2, 27.3, "07:30")]);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ kg: 78.2, fat: 27.3 });
  });
});

describe("Apple Health lines", () => {
  it("joins weight, body fat, lean mass and BMI written at the same time", () => {
    const text = [
      "W;2026-11-30T07:41:12+05:30;78.2;kg",
      "F;2026-11-30T07:41:12+05:30;0.273;%",
      "L;2026-11-30T07:41:13+05:30;56.9;kg",
      "B;2026-11-30T07:41:12+05:30;26.1;count",
      "W;2026-11-29T07:35:00+05:30;78.6;kg",
    ].join("\n");
    const { readings, skipped } = parseHealthLines(text);
    expect(skipped).toBe(0);
    expect(readings).toHaveLength(2);
    expect(readings[1]).toEqual({ at: "2026-11-30T02:11:00.000Z", payload: { kg: 78.2, body_fat_pct: 27.3, lean_kg: 56.9, bmi: 26.1 } });
  });

  it("converts pounds, accepts commas and decimal commas, and skips what makes no sense", () => {
    const text = ["W;2026-11-28T08:00:00+05:30;172,4;lb", "W,2026-11-27T08:00:00+05:30,77.0,kg", "W;not a date;70;kg", "W;2026-11-26T08:00:00+05:30;7;kg", "F;2026-11-20T08:00:00+05:30;25;%", "hello"].join("\n");
    const { readings, skipped } = parseHealthLines(text);
    expect(readings.map((r) => r.payload.kg)).toEqual([77, 78.2]);
    expect(skipped).toBe(4);
  });

  it("dates weigh-ins by the person's day and sums up for the Shortcut", () => {
    expect(importDay("2026-11-30T02:11:00.000Z", TZ, 5)).toBe("2026-11-30");
    expect(importDay("2026-11-29T21:00:00.000Z", TZ, 5)).toBe("2026-11-29");
    const { readings } = parseHealthLines("W;2026-11-30T07:41:12+05:30;78.2;kg\nF;2026-11-30T07:41:12+05:30;27.3;%");
    expect(importSummary(1, 1, readings[0], TZ)).toBe("Temple has 1 weigh-ins from Apple Health. 1 new or updated. Latest: 78.2 kg, body fat 27.3% on 30 November.");
    expect(importSummary(0, 0, undefined, TZ)).toMatch(/No weigh-ins found/);
  });
});

describe("PICOOC screenshots in the trend", () => {
  const doc = (day: string, markers: { name: string; value: number; unit: string }[]) =>
    ({
      id: day,
      kind: "body_scale",
      title: "PICOOC scale",
      doc_date: day,
      notes: null,
      status: "done",
      pages: null,
      mime: "image/jpeg",
      created_at: `${day}T08:00:00Z`,
      updated_at: `${day}T08:00:00Z`,
      extraction: { doc_date: day, summary: [], markers: markers.map((m) => ({ ...m, raw_name: m.name, value_text: String(m.value), ref_low: null, ref_high: null, ref_text: null, flag: "unknown" })) },
    }) as never;

  it("reads weight and body fat from scale records and merges them with weigh-ins", async () => {
    const { scaleReadings, mergeReadings } = await import("@/lib/domain/body-trend");
    const scale = scaleReadings([doc("2026-06-02", [{ name: "Weight", value: 72, unit: "kg" }, { name: "Body fat", value: 24.1, unit: "%" }]), doc("2026-11-30", [{ name: "Weight", value: 78.4, unit: "kg" }])]);
    expect(scale.map((r) => [r.day, r.kg, r.fat])).toEqual([["2026-06-02", 72, 24.1], ["2026-11-30", 78.4, null]]);
    const merged = mergeReadings(bodyReadings([weighIn("2026-11-30", 78.2, 27.3)]), scale);
    expect(merged.map((r) => [r.day, r.kg])).toEqual([["2026-06-02", 72], ["2026-11-30", 78.2]]);
    expect(bodyTrend(merged, "2026-11-30")!.notable).toBe("Weight up 6.2 kg in 6 months, from 72 kg in June to 78.2 kg. Body fat 24.1% to 27.3%.");
  });
});

describe("ready-made Shortcut columns", () => {
  it("zips dates, values and units into lines", async () => {
    const { linesFromColumns } = await import("@/lib/domain/health-import");
    const text = linesFromColumns({
      wd: "2026-11-29T07:35:00+05:30\n2026-11-30T07:41:12+05:30",
      wv: "78.6\n78.2",
      wu: "kg\nkg",
      fd: "2026-11-30T07:41:12+05:30",
      fv: "0.273",
    });
    expect(text).toBe("W;2026-11-29T07:35:00+05:30;78.6;kg\nW;2026-11-30T07:41:12+05:30;78.2;kg\nF;2026-11-30T07:41:12+05:30;0.273;%");
    expect(parseHealthLines(text).readings.at(-1)).toMatchObject({ payload: { kg: 78.2, body_fat_pct: 27.3 } });
    expect(linesFromColumns({ wd: "2026-11-29T07:35:00+05:30", wv: "1\n2" })).toBe("");
  });
});
