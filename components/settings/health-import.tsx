"use client";

import { useEffect, useState } from "react";
import { apiGet, apiSend } from "@/lib/client/api";
import { Sheet } from "../sheet";
import { useToast } from "../toast";
import { ChevronRightIcon, ScaleIcon } from "../icons";

type KeyStatus = { created_at: string; last_used_at: string | null; last_count: number | null } | null;

const STEPS: { title: string; detail: string }[] = [
  { title: "Open Shortcuts, tap +, name it \"Temple weigh-ins\".", detail: "" },
  {
    title: "Add \"Find Health Samples\".",
    detail: "Type: Weight. Add a filter: Start Date is in the last 180 days. Leave Limit off.",
  },
  {
    title: "Add \"Repeat with Each\" on Health Samples, and inside it add \"Text\".",
    detail: "Type W; then insert Repeat Item, pick Start Date, and set its Date Format to ISO 8601. Then type ; and insert Repeat Item, Value, then ; and Repeat Item, Unit. It reads: W;Start Date;Value;Unit",
  },
  { title: "Still inside the repeat, add \"Add to Variable\".", detail: "Variable name: Lines." },
  {
    title: "Below the repeat, do steps 2 to 4 again for body fat.",
    detail: "Type: Body Fat Percentage, and start the Text with F instead of W. (Optional: Lean Body Mass with L, Body Mass Index with B.)",
  },
  { title: "Add \"Combine Text\".", detail: "Combine Lines with New Lines." },
  {
    title: "Add \"Get Contents of URL\".",
    detail: "URL below. Method: POST. Header: Authorization, value: Bearer, a space, then your key. Request Body: JSON, one Text field named lines with Combined Text as its value.",
  },
  { title: "Add \"Show Result\" and run the Shortcut once.", detail: "It sends six months at once and shows how many weigh-ins Temple has. Later, run it after you weigh in, or set a daily automation." },
];

function when(iso: string | null): string {
  if (!iso) return "never";
  return new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

/** Settings row: Apple Health weigh-ins through a Shortcut, with a one-time import key. */
export function HealthImportRow() {
  const { show } = useToast();
  const [status, setStatus] = useState<KeyStatus | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const url = typeof window !== "undefined" ? `${window.location.origin}/api/health/import` : "/api/health/import";

  useEffect(() => {
    apiGet<{ key: KeyStatus }>("/api/health/key")
      .then((r) => setStatus(r.key))
      .catch(() => setStatus(null));
  }, []);

  async function makeKey() {
    setBusy(true);
    try {
      const r = await apiSend<{ key: string }>("POST", "/api/health/key");
      setKey(r.key);
      setStatus({ created_at: new Date().toISOString(), last_used_at: null, last_count: null });
    } catch {
      show("Could not make a key. Try again.", "tip");
    } finally {
      setBusy(false);
    }
  }

  async function removeKey() {
    setBusy(true);
    try {
      await apiSend("DELETE", "/api/health/key");
      setKey(null);
      setStatus(null);
      show("Key removed. The Shortcut no longer works.", "info");
    } catch {
      show("Could not remove the key. Try again.", "tip");
    } finally {
      setBusy(false);
    }
  }

  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      show(`${what} copied.`, "good");
    } catch {
      show("Could not copy. Press and hold the text to copy it.", "tip");
    }
  }

  const sub = status === undefined ? "Checking..." : status ? `Key made. Last import: ${when(status.last_used_at)}${status.last_count !== null ? `, ${status.last_count} saved` : ""}` : "Weigh-ins from your scale, through a Shortcut";

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="pressable flex min-h-[52px] w-full items-center gap-3 px-4 py-2 text-left">
        <ScaleIcon className="size-5 shrink-0 text-brand" />
        <span className="min-w-0 flex-1">
          <span className="block text-[17px]">Apple Health</span>
          <span className="block text-[13px] leading-snug text-ink-3">{sub}</span>
        </span>
        <ChevronRightIcon className="size-4 shrink-0 text-ink-3" />
      </button>
      {open ? (
        <Sheet open title="Apple Health weigh-ins" onClose={() => setOpen(false)}>
          <p className="mb-4 text-[15px] leading-relaxed text-ink-2">
            Your scale (PICOOC) writes every weigh-in to Apple Health. A Shortcut sends weight and body fat to Temple, so the app can spot trends and your targets follow your real weight. The key below can only add weigh-ins. It cannot read anything.
          </p>
          {key ? (
            <div className="mb-4 rounded-2xl bg-tip/10 p-3.5">
              <p className="text-[13px] font-semibold uppercase tracking-wide text-ink-3">Your key (shown only now)</p>
              <p className="mt-1.5 select-all break-all font-mono text-[13px]">{key}</p>
              <button type="button" onClick={() => void copy(`Bearer ${key}`, "Header value")} className="pressable mt-2.5 h-10 w-full rounded-xl bg-surface text-[15px] font-semibold text-brand">
                Copy &quot;Bearer&quot; and the key
              </button>
            </div>
          ) : (
            <button type="button" disabled={busy} onClick={() => void makeKey()} className="pressable mb-4 h-12 w-full rounded-2xl bg-brand text-[15px] font-semibold text-brand-ink disabled:opacity-50">
              {status ? "Make a new key (the old one stops working)" : "Make an import key"}
            </button>
          )}
          <div className="mb-4 rounded-2xl bg-surface-2 p-3.5">
            <p className="text-[13px] font-semibold uppercase tracking-wide text-ink-3">URL for the Shortcut</p>
            <p className="mt-1.5 select-all break-all font-mono text-[13px]">{url}</p>
            <button type="button" onClick={() => void copy(url, "URL")} className="pressable mt-2.5 h-10 w-full rounded-xl bg-surface text-[15px] font-semibold text-brand">
              Copy the URL
            </button>
          </div>
          <ol className="mb-4 flex flex-col gap-3">
            {STEPS.map((s, i) => (
              <li key={s.title} className="flex gap-3">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand/15 text-[13px] font-semibold text-brand">{i + 1}</span>
                <span className="text-[15px] leading-relaxed">
                  <span className="font-semibold">{s.title}</span>
                  {s.detail ? <span className="block text-ink-2">{s.detail}</span> : null}
                </span>
              </li>
            ))}
          </ol>
          {status ? (
            <button type="button" disabled={busy} onClick={() => void removeKey()} className="pressable h-11 w-full rounded-2xl bg-surface-2 text-[15px] font-semibold text-care disabled:opacity-50">
              Remove the key
            </button>
          ) : null}
        </Sheet>
      ) : null}
    </>
  );
}
