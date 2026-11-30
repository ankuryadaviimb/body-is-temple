import { describe, expect, it } from "vitest";
import { mealUserPrompt } from "@/lib/ai/meal-normalize";
import { addMealCorrection, DEFAULT_SETTINGS, SettingsUpdate, withDefaults } from "@/lib/domain/settings";

describe("meal fixes", () => {
  it("remembers the latest fix per misread, newest last, at most 12", () => {
    let list = addMealCorrection([], "khichdi", "kadhi chawal");
    list = addMealCorrection(list, "poha", "upma");
    list = addMealCorrection(list, "Khichdi", "kadhi chawal, 1 bowl");
    expect(list).toEqual([{ from: "poha", to: "upma" }, { from: "Khichdi", to: "kadhi chawal, 1 bowl" }]);
    expect(addMealCorrection(list, "dal", "Dal")).toBe(list);
    for (let i = 0; i < 20; i++) list = addMealCorrection(list, `food ${i}`, `other ${i}`);
    expect(list).toHaveLength(12);
    expect(list.at(-1)).toEqual({ from: "food 19", to: "other 19" });
  });

  it("cannot be set from the Settings screen, and old settings load without it", () => {
    expect(SettingsUpdate.safeParse({ meal_corrections: [{ from: "a", to: "b" }] }).success).toBe(false);
    expect(withDefaults({ tz: "Asia/Kolkata" }).meal_corrections).toEqual([]);
    expect(DEFAULT_SETTINGS.meal_corrections).toEqual([]);
  });

  it("tells the AI to trust the person's words and not repeat past misreads", () => {
    const p = mealUserPrompt("lunch", "kadhi chawal, 1 bowl", [{ from: "khichdi", to: "kadhi chawal" }]);
    expect(p).toContain('The person says this meal is: "kadhi chawal, 1 bowl". Trust their words');
    expect(p).toContain('"khichdi" was really "kadhi chawal"');
    expect(mealUserPrompt(null, null)).toBe("Identify this meal.");
  });
});
