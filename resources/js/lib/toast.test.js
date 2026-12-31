import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { dismiss, hold, notify, release, toasts } from "./toast.js";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  toasts.splice(0);
  vi.useRealTimers();
});

test("good news goes by itself; a failure waits to be read", () => {
  notify.ok("Saved.");
  notify.info("Changed.", "NAME");
  const bad = notify.bad("Not saved.");
  vi.advanceTimersByTime(4300);
  expect(toasts.map((toast) => toast.message)).toEqual(["Not saved."]);
  release(bad);
  vi.advanceTimersByTime(60_000);
  expect(toasts).toHaveLength(1);
  dismiss(bad);
  dismiss(bad);
  expect(toasts).toHaveLength(0);
});

test("one that is being read stays until it is let go", () => {
  const id = notify.ok("Saved.");
  hold(id);
  vi.advanceTimersByTime(60_000);
  expect(toasts).toHaveLength(1);
  release(id);
  vi.advanceTimersByTime(4300);
  expect(toasts).toHaveLength(0);
});

test("a thrown error in the server's words, without saying them twice", () => {
  notify.error({ message: "It does not load.", problems: ["one", "two"] });
  notify.error({ message: "one", problems: ["one"] });
  notify.error(undefined);
  expect(toasts.map(({ message, detail }) => [message, detail])).toEqual([
    ["It does not load.", "one\ntwo"],
    ["one", ""],
    ["Something went wrong.", ""],
  ]);
});
