import { logicalDayFor } from "./logical-day";

/**
 * Parses what the Apple Health Shortcut sends: one line per Health sample,
 *   W;2026-11-30T07:41:12+05:30;78.2;kg      weight
 *   F;2026-11-30T07:41:12+05:30;27.3;%       body fat percentage
 *   L;2026-11-30T07:41:12+05:30;56.9;kg      lean body mass
 *   B;2026-11-30T07:41:12+05:30;26.1;count   body mass index
 * A smart scale such as PICOOC writes these with the same time, so they are joined into one
 * weigh-in. Commas also work as separators. Anything out of range is skipped, never guessed.
 */

export const MAX_IMPORT_READINGS = 3000;

export type ImportedWeighIn = {
  /** ISO time of the weigh-in, to the minute. */
  at: string;
  payload: { kg: number; body_fat_pct?: number; lean_kg?: number; bmi?: number };
};

export type ParsedImport = { readings: ImportedWeighIn[]; skipped: number };

type Sample = { type: "W" | "F" | "L" | "B"; t: number; value: number };

const LB_TO_KG = 0.45359237;
const round1 = (n: number) => Math.round(n * 10) / 10;

function toNumber(raw: string): number | null {
  const n = Number(raw.trim().replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

/** Converts to kg, percent or plain BMI. Returns null when the unit or value makes no sense. */
function normalize(type: Sample["type"], value: number, unit: string): number | null {
  const u = unit.trim().toLowerCase();
  if (type === "W" || type === "L") {
    const kg = u === "lb" || u === "lbs" || u === "pound" || u === "pounds" ? value * LB_TO_KG : u === "g" ? value / 1000 : value;
    const [min, max] = type === "W" ? [25, 300] : [10, 200];
    return kg >= min && kg <= max ? round1(kg) : null;
  }
  if (type === "F") {
    // Health keeps body fat as a fraction; Shortcuts may show it as 0.273 or as 27.3.
    const pct = value > 0 && value <= 1 ? value * 100 : value;
    return pct >= 2 && pct <= 75 ? round1(pct) : null;
  }
  return value >= 10 && value <= 80 ? round1(value) : null;
}

export function parseHealthLines(text: string): ParsedImport {
  const samples: Sample[] = [];
  let skipped = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const parts = (line.includes(";") ? line.split(";") : line.split(",")).map((p) => p.trim());
    const type = parts[0]?.toUpperCase();
    if (type !== "W" && type !== "F" && type !== "L" && type !== "B") {
      skipped += 1;
      continue;
    }
    const t = Date.parse(parts[1] ?? "");
    const value = toNumber(parts[2] ?? "");
    const normalized = value === null || !Number.isFinite(t) ? null : normalize(type, value, parts[3] ?? "");
    // Future readings are a clock problem, not a weigh-in.
    if (normalized === null || t > Date.now() + 10 * 60_000) {
      skipped += 1;
      continue;
    }
    samples.push({ type, t: Math.floor(t / 60_000) * 60_000, value: normalized });
  }

  // One weigh-in per weight sample (per minute); the other measures join the nearest weight
  // within 10 minutes, since the scale writes them all at once.
  const weights = new Map<number, ImportedWeighIn>();
  for (const s of samples) {
    if (s.type === "W" && !weights.has(s.t)) weights.set(s.t, { at: new Date(s.t).toISOString(), payload: { kg: s.value } });
  }
  const times = [...weights.keys()].sort((a, b) => a - b);
  for (const s of samples) {
    if (s.type === "W") continue;
    let best: number | null = null;
    for (const t of times) if (Math.abs(t - s.t) <= 10 * 60_000 && (best === null || Math.abs(t - s.t) < Math.abs(best - s.t))) best = t;
    if (best === null) {
      skipped += 1;
      continue;
    }
    const p = weights.get(best)!.payload;
    if (s.type === "F") p.body_fat_pct = s.value;
    if (s.type === "L") p.lean_kg = s.value;
    if (s.type === "B") p.bmi = s.value;
  }
  const readings = times.map((t) => weights.get(t)!);
  return { readings: readings.slice(-MAX_IMPORT_READINGS), skipped: skipped + Math.max(0, readings.length - MAX_IMPORT_READINGS) };
}

/** The logical day of an imported weigh-in (no wake or sleep anchors: weigh-ins are mornings). */
export function importDay(at: string, tz: string, dayStartHour: number): string {
  return logicalDayFor(at, [], tz, dayStartHour);
}

/** Text the Shortcut shows when it finishes. */
export function importSummary(saved: number, total: number, latest: ImportedWeighIn | undefined, tz: string): string {
  if (total === 0) return "No weigh-ins found. Check that the Shortcut finds Weight samples in Apple Health.";
  const when = latest ? new Date(latest.at).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: tz }) : "";
  const fat = latest?.payload.body_fat_pct !== undefined ? `, body fat ${latest.payload.body_fat_pct}%` : "";
  const fresh = saved === 0 ? "All already in Temple." : `${saved} new or updated.`;
  return `Temple has ${total} weigh-ins from Apple Health. ${fresh}${latest ? ` Latest: ${latest.payload.kg} kg${fat} on ${when}.` : ""}`;
}

/**
 * The ready-made Shortcut sends each measure as columns, one value per line, in the same
 * order: wd (weight dates, ISO 8601), wv (weight values), wu (weight units), fd and fv (body
 * fat dates and values), ld/lv/lu (lean mass) and bd/bv (BMI). This turns them into lines.
 */
export function linesFromColumns(body: Record<string, unknown>): string {
  const col = (key: string): string[] => {
    const v = body[key];
    const text = Array.isArray(v) ? v.map(String).join("\n") : typeof v === "string" ? v : "";
    return text.split(/\r?\n/).map((x) => x.trim()).filter((x) => x.length > 0);
  };
  const out: string[] = [];
  const add = (type: string, dates: string[], values: string[], units: string[], fallbackUnit: string) => {
    if (dates.length !== values.length) return;
    dates.forEach((d, i) => out.push(`${type};${d};${values[i]};${units.length === dates.length ? units[i] : fallbackUnit}`));
  };
  add("W", col("wd"), col("wv"), col("wu"), "kg");
  add("F", col("fd"), col("fv"), [], "%");
  add("L", col("ld"), col("lv"), col("lu"), "kg");
  add("B", col("bd"), col("bv"), [], "count");
  return out.join("\n");
}
