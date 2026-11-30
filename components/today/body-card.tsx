"use client";

import { useRouter } from "next/navigation";
import { queueAsk } from "@/lib/client/coach";
import type { BodyTrend } from "@/lib/domain/body-trend";
import { ChevronRightIcon, ScaleIcon } from "../icons";

/**
 * Shown on Today only when the weight change over months is large enough to say out loud.
 * The numbers are computed by code from weigh-ins; the coach explains them on tap.
 */
export function BodyTrendCard({ trend }: { trend: BodyTrend }) {
  const router = useRouter();
  if (!trend.notable) return null;
  return (
    <section aria-label="Weight trend" className="fade-in rounded-[24px] bg-surface p-4 shadow-card">
      <p className="flex items-center gap-1.5 text-[13px] font-semibold uppercase tracking-wide text-move">
        <ScaleIcon className="size-4" /> Weight trend
      </p>
      <p className="mt-2 text-[16px] font-semibold leading-snug">{trend.notable}</p>
      <button
        type="button"
        onClick={async () => {
          await queueAsk("weight");
          router.push("/coach");
        }}
        className="pressable mt-3 flex h-11 w-full items-center justify-between rounded-2xl bg-surface-2 px-4 text-[15px] font-semibold text-brand"
      >
        Why, and what to change
        <ChevronRightIcon className="size-4" />
      </button>
    </section>
  );
}
