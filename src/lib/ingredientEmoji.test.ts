import { describe, expect, it } from "vitest";
import { defaultIngredientEmoji, resolveIngredientEmoji } from "./ingredientEmoji";

describe("ingredientEmoji", () => {
  it("uses stored emoji when present", () => {
    expect(resolveIngredientEmoji("🎃", "Bí đỏ", "fruit-vegetables")).toBe("🎃");
  });

  it("falls back to name defaults", () => {
    expect(defaultIngredientEmoji("Cà Rốt", "root-vegetables")).toBe("🥕");
    expect(defaultIngredientEmoji("Nấm hương", "mushrooms")).toBe("🍄");
  });

  it("falls back to aisle when name is unknown", () => {
    expect(defaultIngredientEmoji("Món lạ xyz", "leafy-greens")).toBe("🥬");
  });
});
