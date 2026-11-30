"use client";

import { useState } from "react";
import { usePhotoUrl } from "@/lib/client/hooks";
import { eventDetail, eventTitle, timeLabel } from "@/lib/client/labels";
import { analysisStuck, reanalyzeMeal, updateEvent } from "@/lib/client/log";
import { retryFailed } from "@/lib/client/sync";
import { usePendingDeletes } from "@/lib/client/pending-delete";
import type { LocalEvent } from "@/lib/client/db";
import { MEAL_SLOTS, mealAnalysisOf, type EventKind } from "@/lib/domain/events";
import { addDays, localParts, localToInstant } from "@/lib/domain/time";
import { EventIcon } from "../event-visuals";
import { TrashIcon } from "../icons";
import { Choice, Sheet } from "../sheet";
import { useToast } from "../toast";

function Thumb({ event }: { event: LocalEvent }) {
  const mediaId = typeof event.payload.media_id === "string" ? event.payload.media_id : undefined;
  const url = usePhotoUrl(event.id, mediaId);
  if (!url) return null;
  // eslint-disable-next-line @next/next/no-img-element -- private, same-origin photo
  return <img src={url} alt="" className="mt-2 h-24 w-full max-w-56 rounded-2xl object-cover" />;
}

function isAnalyzing(e: LocalEvent) {
  return e.kind === "meal" && e.meta?.ai_status === "pending";
}

/** Today's log as a timeline. Tap a row to edit it; the trash button deletes with Undo. */
export function Timeline({ events, tz, readOnly = false }: { events: LocalEvent[]; tz: string; readOnly?: boolean }) {
  const [editing, setEditing] = useState<LocalEvent | null>(null);
  const pending = usePendingDeletes();
  const { deleteWithUndo } = useToast();
  const sorted = events.filter((e) => !pending.has(e.id)).sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));

  if (sorted.length === 0) {
    return (
      <div className="rounded-[24px] border border-dashed border-line px-6 py-8 text-center">
        <p className="font-medium">Nothing logged yet</p>
        <p className="mt-1 text-sm text-ink-2">Every tap above lands here, newest first.</p>
      </div>
    );
  }

  return (
    <>
      <ol className="overflow-hidden rounded-[24px] bg-surface shadow-card">
        {sorted.map((e, i) => {
          const detail = eventDetail(e);
          const last = i === sorted.length - 1;
          return (
            <li key={e.id} className="relative flex items-stretch">
              <button
                type="button"
                disabled={readOnly}
                onClick={() => setEditing(e)}
                className="flex min-w-0 flex-1 items-start gap-3 py-3.5 pl-4 pr-2 text-left"
              >
                <EventIcon kind={e.kind as EventKind} size="sm" drink={typeof e.payload.type === "string" ? e.payload.type : undefined} />
                <span className="min-w-0 flex-1 pb-1">
                  <span className="flex items-baseline gap-2">
                    <span className="truncate text-[15px] font-semibold">{eventTitle(e)}</span>
                    <span className="tabular ml-auto shrink-0 text-xs text-ink-3">{timeLabel(e, tz)}</span>
                  </span>
                  {detail ? (
                    <span className={`mt-0.5 block text-sm leading-snug ${isAnalyzing(e) ? "animate-pulse text-ink-3" : "text-ink-2"}`}>{detail}</span>
                  ) : null}
                  {e.kind === "meal" ? <Thumb event={e} /> : null}
                  {e.sync !== "synced" ? (
                    <span className={`mt-1 inline-flex items-center gap-1 text-xs ${e.sync === "error" ? "text-care" : "text-ink-3"}`}>
                      <span className={`size-1.5 rounded-full ${e.sync === "error" ? "bg-care" : "bg-tip"}`} />
                      {e.sync === "error" ? "Not saved, tap to fix" : "Waiting to sync"}
                    </span>
                  ) : null}
                </span>
              </button>
              {!readOnly ? (
                <button
                  type="button"
                  onClick={() => deleteWithUndo(e.id, `${eventTitle(e)} deleted.`)}
                  className="pressable flex w-12 shrink-0 items-start justify-center pt-4 text-ink-3"
                  aria-label={`Delete ${eventTitle(e)}`}
                >
                  <TrashIcon className="size-[18px]" />
                </button>
              ) : null}
              {!last ? <span className="absolute bottom-0 left-[3.75rem] right-0 h-px bg-line" aria-hidden /> : null}
            </li>
          );
        })}
      </ol>
      {editing ? <EditSheet event={editing} tz={tz} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

/** Edit any entry. For a meal it starts with what the AI read, so a wrong item is one fix away. */
export function EditSheet({ event, tz, onClose }: { event: LocalEvent; tz: string; onClose: () => void }) {
  const p = localParts(event.occurred_at, tz);
  const { deleteWithUndo, show } = useToast();
  const [time, setTime] = useState(`${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`);
  const [date, setDate] = useState(p.date);
  const calendarToday = localParts(new Date(), tz).date;
  const dayOptions = [...new Set([addDays(calendarToday, -1), calendarToday, p.date])].sort().map((d) => ({
    value: d,
    label: d === calendarToday ? "Today" : d === addDays(calendarToday, -1) ? "Yesterday" : new Date(`${d}T12:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }),
  }));
  const [hh, mm] = time.split(":").map(Number);
  const chosenAt = localToInstant(date, hh * 60 + mm, tz);
  const inFuture = chosenAt.getTime() > new Date().getTime() + 60_000;
  const [slot, setSlot] = useState<string | undefined>(event.payload.slot as string | undefined);
  const typed = typeof event.payload.text === "string" ? event.payload.text : "";
  const read = event.kind === "meal" ? mealAnalysisOf(event) : null;
  const aiRead = read ? read.items.map((i) => (i.qty && i.qty > 1 ? `${i.qty} ${i.name}` : i.name)).join(", ") : "";
  // Typed words first; otherwise what the AI read, ready to correct.
  const initialText = typed || aiRead;
  const [text, setText] = useState<string>(initialText);
  const textEdited = text.trim().length > 0 && text.trim() !== initialText.trim();

  async function save() {
    if (inFuture) return;
    const at = chosenAt.toISOString();
    const payload: Record<string, unknown> = {};
    if (event.kind === "meal") {
      if (slot && slot !== event.payload.slot) payload.slot = slot;
      // Only a real change is sent: that is what makes the server read the meal again.
      if (textEdited) payload.text = text.trim().slice(0, 500);
    }
    await updateEvent(event.id, { occurred_at: at, ...(Object.keys(payload).length ? { payload } : {}) });
    if (textEdited) show("Saved. Reading the meal again with your words.", "info");
    onClose();
  }

  const status = event.meta?.ai_status;
  const canRetry = event.kind === "meal" && (status === "failed" || analysisStuck(event, new Date()));

  return (
    <Sheet open title={eventTitle(event)} onClose={onClose}>
      {event.sync === "error" ? (
        <div className="mb-5 rounded-2xl bg-care/10 p-3.5">
          <p className="text-[14px] leading-relaxed">This entry has not reached the server yet. It is safe on this phone.</p>
          <button
            type="button"
            onClick={async () => {
              await retryFailed(event.id);
              show("Sending it again.", "info");
              onClose();
            }}
            className="pressable mt-2.5 h-10 w-full rounded-xl bg-surface text-[15px] font-semibold text-brand"
          >
            Send it again
          </button>
        </div>
      ) : null}
      {canRetry ? (
        <button
          type="button"
          onClick={async () => {
            try {
              await reanalyzeMeal(event.id);
              show("Reading it again. Details appear in a few seconds.", "info");
              onClose();
            } catch {
              show("Could not reach the server. Try again when online, or describe the meal below.", "tip");
            }
          }}
          className="pressable mb-5 flex h-12 w-full items-center justify-center rounded-2xl bg-brand/15 text-[15px] font-semibold text-brand"
        >
          Read this meal again
        </button>
      ) : null}
      {event.kind === "meal" ? (
        <label className="mb-5 block">
          <span className="mb-2 block text-[13px] font-semibold uppercase tracking-wide text-ink-3">What was it?</span>
          <textarea
            value={text}
            maxLength={500}
            rows={2}
            onChange={(e) => setText(e.target.value)}
            placeholder="e.g. kadhi chawal, 1 bowl; 2 roti"
            className="w-full resize-none rounded-2xl bg-surface-2 px-4 py-3 text-base leading-snug"
          />
          <span className="mt-1.5 block text-[13px] leading-relaxed text-ink-3">
            {aiRead && !typed
              ? "This is what Temple read from the photo. Fix any item or amount and save: it reads the meal again with your words, and remembers the fix."
              : "Name the foods and amounts. Saving a change reads the meal again with your words."}
          </span>
        </label>
      ) : null}
      <Choice label="Day" value={date} onChange={setDate} options={dayOptions} />
      <label className="mb-5 block">
        <span className="mb-2 block text-[13px] font-semibold uppercase tracking-wide text-ink-3">Time</span>
        <input type="time" value={time} onChange={(e) => e.target.value && setTime(e.target.value)} className="h-12 w-full rounded-2xl bg-surface-2 px-4 text-base" />
        {inFuture ? <span className="mt-2 block text-[13px] text-care">That time has not happened yet. Pick an earlier time or Yesterday.</span> : null}
      </label>
      {event.kind === "meal" ? (
        <>
          <Choice
            label="Meal"
            value={slot}
            onChange={(v) => setSlot(v)}
            options={MEAL_SLOTS.map((s) => ({ value: s, label: s === "late" ? "Late" : s[0].toUpperCase() + s.slice(1) }))}
          />
        </>
      ) : null}
      <div className="flex gap-3">
        <button
          type="button"
          onClick={() => {
            deleteWithUndo(event.id, `${eventTitle(event)} deleted.`);
            onClose();
          }}
          className="pressable flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl bg-care/10 font-semibold text-care"
        >
          <TrashIcon className="size-4" /> Delete
        </button>
        <button type="button" disabled={inFuture} onClick={() => void save()} className="pressable h-12 flex-[2] rounded-2xl bg-brand font-semibold text-brand-ink disabled:opacity-50">
          Save
        </button>
      </div>
    </Sheet>
  );
}
