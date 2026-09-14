import { describe, expect, it, beforeEach } from "vitest";
import {
  formatLastOrderQty,
  getLastOrderQty,
  setLastOrderQty,
} from "./orderIngredientLastQty";

const USER = "user-test";

beforeEach(() => {
  localStorage.clear();
});

describe("orderIngredientLastQty", () => {
  it("stores and returns the last confirmed qty", () => {
    setLastOrderQty(USER, "Cà Rốt", { value: "20", unit: "kg", mode: "measure" });
    expect(getLastOrderQty(USER, "cà rốt")).toEqual({
      value: "20",
      unit: "kg",
      mode: "measure",
    });
    expect(formatLastOrderQty(getLastOrderQty(USER, "Cà Rốt")!)).toBe("20kg");
  });

  it("formats money mode as k", () => {
    setLastOrderQty(USER, "Lá quế", { value: "10", unit: "k", mode: "money" });
    expect(formatLastOrderQty(getLastOrderQty(USER, "Lá quế")!)).toBe("10k");
  });

  it("clears invalid or empty values", () => {
    setLastOrderQty(USER, "Gừng", { value: "3", unit: "kg", mode: "measure" });
    setLastOrderQty(USER, "Gừng", null);
    expect(getLastOrderQty(USER, "Gừng")).toBeNull();
  });
});
