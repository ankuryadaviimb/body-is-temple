import type { StoredEvent } from "./events";
import type { HealthDocument } from "./records";
import { addDays, daysBetween } from "./time";

/**
 * Weight and body fat over months, computed by code (never by the AI), so the numbers the
 * app and the coach quote are exact. Readings come from weigh-ins: logged in the app, or
 * imported from Apple Health (where the PICOOC scale writes each measurement).
 */

export const BODY_TREND_DAYS = 200;

export type BodyReading = { day: string; at: string; kg: number; fat: number | null };

export type BodyChange = {
  /** The window: about 30, 90 or 180 days back from the latest reading. */
  days: 30 | 90 | 180;
  fromDay: string;
  fromKg: number;
  kg: number;
  fromFat: number | null;
  /** Change in body fat percentage points, when both ends have it. */
  fat: number | null;
};

export type BodyTrend = {
  latest: BodyReading;
  readings: number;
  firstDay: string;
  changes: BodyChange[];
  /** One plain sentence when the change is large enough to say out loud, otherwise null. */
  notable: string | null;
};

const round1 = (n: number) => Math.round(n * 10) / 10;

/** One reading per day: the first of the day, since morning weights are the most comparable. */
export function bodyReadings(events: StoredEvent[]): BodyReading[] {
  const byDay = new Map<string, BodyReading>();
  for (const e of events) {
    if (e.kind !== "weigh_in") continue;
    const p = e.payload as { kg?: unknown; body_fat_pct?: unknown };
    if (typeof p.kg !== "number" || !Number.isFinite(p.kg)) continue;
    const fat = typeof p.body_fat_pct === "number" && Number.isFinite(p.body_fat_pct) ? p.body_fat_pct : null;
    const r: BodyReading = { day: e.logical_day, at: e.occurred_at, kg: p.kg, fat };
    const seen = byDay.get(r.day);
    if (!seen || r.at < seen.at) byDay.set(r.day, seen && seen.fat !== null && r.fat === null ? { ...r, fat: seen.fat } : r);
  }
  return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
}

/**
 * Readings from PICOOC scale screenshots (records of kind body_scale), so the trend works
 * without the Apple Health Shortcut. Uses the "Weight" and "Body fat" values read from them.
 */
export function scaleReadings(docs: HealthDocument[]): BodyReading[] {
  const out: BodyReading[] = [];
  for (const d of docs) {
    if (d.kind !== "body_scale" || !d.extraction) continue;
    const weight = d.extraction.markers.find((m) => m.name.toLowerCase() === "weight" && typeof m.value === "number");
    if (!weight || weight.value === null) continue;
    const unit = (weight.unit ?? "kg").toLowerCase();
    const kg = unit.startsWith("lb") ? weight.value * 0.45359237 : unit === "jin" ? weight.value / 2 : weight.value;
    if (kg < 25 || kg > 300) continue;
    const fatMarker = d.extraction.markers.find((m) => m.name.toLowerCase() === "body fat" && typeof m.value === "number");
    const fat = fatMarker && fatMarker.value !== null && fatMarker.value >= 2 && fatMarker.value <= 75 ? fatMarker.value : null;
    const day = d.doc_date ?? d.extraction.doc_date ?? d.created_at.slice(0, 10);
    out.push({ day, at: `${day}T06:00:00.000Z`, kg: round1(kg), fat });
  }
  return out;
}

/** Weigh-ins and scale screenshots together: a weigh-in wins on a day that has both. */
export function mergeReadings(weighIns: BodyReading[], scale: BodyReading[]): BodyReading[] {
  const byDay = new Map<string, BodyReading>();
  for (const r of scale) byDay.set(r.day, r);
  for (const r of weighIns) {
    const s = byDay.get(r.day);
    byDay.set(r.day, s && r.fat === null && s.fat !== null ? { ...r, fat: s.fat } : r);
  }
  return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
}

/** The reading nearest a target day, within a tolerance that grows with the window. */
function nearest(readings: BodyReading[], target: string, toleranceDays: number): BodyReading | null {
  let best: BodyReading | null = null;
  let bestGap = Infinity;
  for (const r of readings) {
    const gap = Math.abs(daysBetween(r.day, target));
    if (gap <= toleranceDays && gap < bestGap) {
      best = r;
      bestGap = gap;
    }
  }
  return best;
}

const WINDOWS: { days: 30 | 90 | 180; tolerance: number; notableKg: number; label: string }[] = [
  { days: 180, tolerance: 30, notableKg: 3, label: "6 months" },
  { days: 90, tolerance: 15, notableKg: 2, label: "3 months" },
  { days: 30, tolerance: 7, notableKg: 1.5, label: "a month" },
];

function monthOf(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" });
}

export function bodyTrend(readings: BodyReading[], today: string): BodyTrend | null {
  if (readings.length === 0) return null;
  const latest = readings[readings.length - 1];
  // An old last reading says nothing about now.
  if (daysBetween(latest.day, today) > 45) return null;
  const earlier = readings.slice(0, -1);
  const changes: BodyChange[] = [];
  for (const w of WINDOWS) {
    const from = nearest(earlier, addDays(latest.day, -w.days), w.tolerance);
    if (!from) continue;
    changes.push({
      days: w.days,
      fromDay: from.day,
      fromKg: from.kg,
      kg: round1(latest.kg - from.kg),
      fromFat: from.fat,
      fat: from.fat !== null && latest.fat !== null ? round1(latest.fat - from.fat) : null,
    });
  }
  // Say the longest window whose change is large enough; a small drift stays quiet.
  let notable: string | null = null;
  for (const w of WINDOWS) {
    const c = changes.find((x) => x.days === w.days);
    if (!c || Math.abs(c.kg) < w.notableKg) continue;
    const dir = c.kg > 0 ? "up" : "down";
    const fat = c.fat !== null && c.fromFat !== null && latest.fat !== null && Math.abs(c.fat) >= 0.5 ? ` Body fat ${round1(c.fromFat)}% to ${round1(latest.fat)}%.` : "";
    notable = `Weight ${dir} ${Math.abs(c.kg)} kg in ${w.label}, from ${round1(c.fromKg)} kg in ${monthOf(c.fromDay)} to ${round1(latest.kg)} kg.${fat}`;
    break;
  }
  return { latest, readings: readings.length, firstDay: readings[0].day, changes, notable };
}

/** Lines for the coach prompt. Plain numbers only; nothing here comes from free text. */
export function bodyForPrompt(t: BodyTrend | null | undefined): string {
  if (!t) return "";
  const fat = (v: number | null) => (v === null ? "" : `, body fat ${round1(v)}%`);
  const sign = (n: number) => (n > 0 ? `+${n}` : `${n}`);
  const lines = [`- Latest: ${round1(t.latest.kg)} kg${fat(t.latest.fat)} on ${t.latest.day} (${t.readings} days with a reading since ${t.firstDay})`];
  for (const c of [...t.changes].sort((a, b) => a.days - b.days)) {
    lines.push(`- Over ${c.days} days (since ${c.fromDay}): ${sign(c.kg)} kg${c.fat !== null ? `, body fat ${sign(c.fat)} points` : ""}`);
  }
  if (t.notable) lines.push(`- Notable: ${t.notable}`);
  return lines.join("\n");
}
