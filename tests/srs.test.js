import { describe, expect, test } from "vitest";
import { INTERVALS, dueItems, recordAnswer } from "../site/js/srs.js";

describe("test environment", () => {
  test("runs in Asia/Tashkent so date tests are deterministic", () => {
    // UTC+5 all year: getTimezoneOffset() is minutes behind UTC, so -300.
    expect(new Date(2026, 0, 1).getTimezoneOffset()).toBe(-300);
    expect(new Date(2026, 6, 1).getTimezoneOffset()).toBe(-300);
  });
});

describe("INTERVALS", () => {
  test("lists the days for boxes 1..5", () => {
    expect(INTERVALS).toEqual([0, 1, 3, 7, 14]);
  });
});

describe("recordAnswer", () => {
  test("a wrong answer sends the item to box 1, due today", () => {
    const before = { w1: { box: 4, due: "2026-12-30" } };
    expect(recordAnswer(before, "w1", false, "2026-12-20")).toEqual({
      w1: { box: 1, due: "2026-12-20" },
    });
  });

  test("a wrong answer on a new item creates it in box 1", () => {
    expect(recordAnswer({}, "w1", false, "2026-12-20")).toEqual({
      w1: { box: 1, due: "2026-12-20" },
    });
  });

  test("a new item answered correctly starts in box 2, due tomorrow", () => {
    expect(recordAnswer({}, "w1", true, "2026-12-20")).toEqual({
      w1: { box: 2, due: "2026-12-21" },
    });
  });

  test("two correct answers in a row reach box 3, due in 3 days", () => {
    const first = recordAnswer({}, "w1", true, "2026-12-20");
    const second = recordAnswer(first, "w1", true, "2026-12-21");
    expect(second.w1).toEqual({ box: 3, due: "2026-12-24" });
  });

  test("box never goes above 5 and uses the 14-day interval", () => {
    const top = { w1: { box: 5, due: "2026-12-20" } };
    expect(recordAnswer(top, "w1", true, "2026-12-20").w1).toEqual({
      box: 5,
      due: "2027-01-03",
    });
  });

  test("adds days across month and year ends using local dates", () => {
    const box4 = { w1: { box: 4, due: "2026-12-30" } };
    expect(recordAnswer(box4, "w1", true, "2026-12-30").w1).toEqual({
      box: 5,
      due: "2027-01-13",
    });
    const box1 = { w1: { box: 1, due: "2026-02-27" } };
    expect(recordAnswer(box1, "w1", true, "2026-02-27").w1.due).toBe("2026-02-28");
  });

  test("handles a leap day", () => {
    const box2 = { w1: { box: 2, due: "2028-02-28" } };
    expect(recordAnswer(box2, "w1", true, "2028-02-28").w1.due).toBe("2028-03-02");
  });

  test("does not mutate the input map or its entries", () => {
    const entry = { box: 2, due: "2026-12-20" };
    const before = { w1: entry, w2: { box: 1, due: "2026-12-20" } };
    const snapshot = JSON.parse(JSON.stringify(before));
    const after = recordAnswer(before, "w1", true, "2026-12-20");
    expect(before).toEqual(snapshot);
    expect(entry).toEqual({ box: 2, due: "2026-12-20" });
    expect(after).not.toBe(before);
    expect(after.w2).toEqual(before.w2);
  });
});

describe("dueItems", () => {
  const srs = {
    late: { box: 3, due: "2026-12-10" },
    today: { box: 2, due: "2026-12-20" },
    fresh: { box: 1, due: "2026-12-20" },
    future: { box: 1, due: "2026-12-21" },
    low: { box: 1, due: "2026-12-01" },
  };

  test("returns only items due today or earlier, smaller boxes first, then most overdue", () => {
    expect(dueItems(srs, "2026-12-20", 10)).toEqual(["low", "fresh", "today", "late"]);
  });

  test("respects the limit", () => {
    expect(dueItems(srs, "2026-12-20", 2)).toEqual(["low", "fresh"]);
  });

  test("returns an empty list for limit 0 or an empty map", () => {
    expect(dueItems(srs, "2026-12-20", 0)).toEqual([]);
    expect(dueItems({}, "2026-12-20", 5)).toEqual([]);
  });

  test("within one box the older due date comes first", () => {
    const map = {
      b: { box: 2, due: "2026-12-18" },
      a: { box: 2, due: "2026-12-15" },
    };
    expect(dueItems(map, "2026-12-20", 5)).toEqual(["a", "b"]);
  });

  test("does not mutate the input", () => {
    const snapshot = JSON.parse(JSON.stringify(srs));
    dueItems(srs, "2026-12-20", 3);
    expect(srs).toEqual(snapshot);
  });
});
