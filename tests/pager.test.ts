import { describe, expect, it } from "vitest";
import { clampPage, pageItems } from "../src/app/pager";

describe("pager", () => {
  it("shows every page when there are few", () => {
    expect(pageItems(1, 0)).toEqual([]);
    expect(pageItems(1, 1)).toEqual([1]);
    expect(pageItems(2, 5)).toEqual([1, 2, 3, 4, 5]);
  });

  it("keeps first, last and neighbours, with gaps", () => {
    expect(pageItems(7, 20)).toEqual([1, "gap", 6, 7, 8, "gap", 20]);
    expect(pageItems(1, 20)).toEqual([1, 2, 3, 4, "gap", 20]);
    expect(pageItems(20, 20)).toEqual([1, "gap", 17, 18, 19, 20]);
  });

  it("never hides a single page behind an ellipsis", () => {
    expect(pageItems(4, 20)).toEqual([1, 2, 3, 4, 5, "gap", 20]);
    expect(pageItems(5, 7)).toEqual([1, "gap", 4, 5, 6, 7]); // two hidden pages: that's a real gap
    expect(pageItems(4, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("clamps a page into range", () => {
    expect(clampPage(9, 3)).toBe(3);
    expect(clampPage(0, 3)).toBe(1);
    expect(clampPage(2, 0)).toBe(1);
  });
});
