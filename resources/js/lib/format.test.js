import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { watchEffect } from "vue";

let format;
const NOW = new Date("2026-06-15T12:00:00Z");
const before = (seconds) => new Date(NOW - seconds * 1000).toISOString();

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW });
  vi.resetModules();
  format = await import("./format.js");
});
afterEach(() => vi.useRealTimers());

test.each([
  [0, "now"],
  [30, "30 seconds ago"],
  // Not "60 seconds ago" and not "60 minutes ago".
  [59.7, "1 minute ago"],
  [59.8 * 60, "1 hour ago"],
  [3 * 3600, "3 hours ago"],
  [86400, "yesterday"],
  [10 * 86400, "last week"],
  [70 * 86400, "2 months ago"],
  [800 * 86400, "2 years ago"],
])("%d seconds is %s", (seconds, text) => {
  expect(format.ago(before(seconds))).toBe(text);
});

test("a server whose clock is ahead does not put a boot in the future", () => {
  expect(format.ago(before(-90))).toBe("now");
});

test("nothing, and something that is not a date", () => {
  expect([format.ago(null), format.ago("soon"), format.exact(undefined), format.exact("soon")]).toEqual(["—", "—", "", ""]);
  expect(format.exact(before(0))).toBe(NOW.toLocaleString());
});

test("the times move on without anything arriving", async () => {
  const shown = [];
  const at = before(50);
  watchEffect(() => shown.push(format.ago(at)));
  await vi.advanceTimersByTimeAsync(15_000);
  expect(shown).toEqual(["50 seconds ago", "1 minute ago"]);
});

test("one machine, two machines", () => {
  expect([0, 1, 2].map((n) => format.count(n, "machine"))).toEqual(["0 machines", "1 machine", "2 machines"]);
});

test("a row that came while the log was loading is kept, once, and the log has an end", () => {
  const rows = (...ids) => ids.map((id) => ({ id }));
  expect(format.mergeLog(rows(9, 8, 7), rows(8, 7, 6), 3)).toEqual(rows(9, 8, 7));
  expect(format.mergeLog(rows(1), [], 5)).toEqual(rows(1));
});

test("words separated by commas", () => {
  expect(format.words(" hold, rack-2,,hold ")).toEqual(["hold", "rack-2"]);
});

test("a colour for every kind, and one for a kind that is new", () => {
  const tones = ["offer", "script", "tftp", "http", "refused", "new"].map(format.eventTone);
  expect(tones[2]).toBe(tones[3]);
  expect(new Set(tones).size).toBe(5);
  expect(new Set(["virtual", "physical", "sbc", "network", "unknown"].map(format.deviceTone)).size).toBe(5);
});
