import { beforeEach, expect, test, vi } from "vitest";
import fixture from "../test/fixtures/schema.json";
import { api } from "./api.js";
import { always, clone, defaultValue, describe as words, editable, factGroups, factSpec, loadSchema, newTest, normalise, opSpec, schema, showValue, valueKind } from "./schema.js";

beforeEach(() => Object.assign(schema, structuredClone(fixture)));

test("the schema is asked for once, again after a failure, and names each architecture once", async () => {
  const asked = vi.spyOn(api, "policySchema").mockRejectedValueOnce(new Error("no")).mockResolvedValue({ ...fixture, architectures: ["bios", "x64-uefi", "x64-uefi"] });
  await expect(loadSchema()).rejects.toThrow("no");
  await loadSchema();
  await loadSchema();
  expect(asked).toHaveBeenCalledTimes(2);
  expect(schema).toMatchObject({ loaded: true, architectures: ["bios", "x64-uefi"] });
});

test("facts are grouped in the server's order", () => {
  const groups = factGroups();
  expect(groups.flatMap((group) => group.facts)).toHaveLength(fixture.facts.length);
  expect(new Set(groups.map((group) => group.name)).size).toBe(groups.length);
});

test.each([
  ["known", "is", "bool", true],
  ["boot_count", "lte", "number", 2],
  ["boot_count", "between", "range", [0, 3]],
  ["time", "between", "window", ["22:00", "06:00"]],
  ["device_class", "equals", "choice", "physical"],
  ["device_class", "in", "choices", []],
  ["weekday", "not_in", "choices", []],
  ["product", "equals", "text", ""],
  ["product", "not_equals", "text", ""],
  ["product", "glob", "list", []],
  ["product", "exists", "none", null],
  ["from_a_newer_server", "equals", "none", null],
])("%s %s is edited as %s", (fact, op, kind, value) => {
  expect(valueKind(fact, op)).toBe(kind);
  if (kind === "number") expect(defaultValue(fact, op)).toEqual(expect.any(Number));
  else if (kind === "choice") expect(factSpec(fact).choices).toContain(defaultValue(fact, op));
  else if (kind === "bool") expect(defaultValue(fact, op)).toEqual(expect.any(Boolean));
  else expect(defaultValue(fact, op)).toEqual(value);
});

test("a new test starts with something the server would take", () => {
  expect(newTest()).toEqual({ fact: "vendor", op: factSpec("vendor").operators[0], value: defaultValue("vendor", factSpec("vendor").operators[0]) });
  expect(newTest("known").fact).toBe("known");
  expect(always()).toEqual({ all: [] });
});

const is = (fact, op, value, more) => ({ fact, op, value, ...more });

test.each([
  [{ all: [] }, "anything"],
  [{ any: [] }, "nothing (an empty “any”)"],
  [{ not: is("known", "is", true) }, /^not .* yes$/],
  [is("product", "exists"), /is known$/],
  [is("variable", "equals", "web", { key: "role" }), /“role” .*web$/],
  [is("newer", "resembles", "x", { key: "k" }), "newer “k” resembles x"],
  [is("newer", "resembles", "x"), "newer resembles x"],
  [is("time", "between", ["22:00", "06:00"]), /22:00 and 06:00$/],
  [is("tag", "has_any", ["a", "b"]), /a \| b$/],
  [{ all: [is("newer", "is", 1), { any: [is("newer", "is", 2), is("newer", "is", 3)] }] }, /^newer .* 1 and \(newer .* 2 or newer .* 3\)$/],
  [{ any: [{ all: [is("newer", "is", 1)] }, { any: [is("newer", "is", 2), is("newer", "is", 3)] }, { not: is("newer", "is", 4) }] }, /^newer .* 1 or newer .* 2 or newer .* 3 or not newer .* 4$/],
])("%j in words", (node, text) => {
  expect(words(node)).toEqual(typeof text === "string" ? text : expect.stringMatching(text));
});

test("a value in words", () => {
  expect([[], ["a", "b"], true, false, "", null, undefined, 0].map((value) => showValue(value))).toEqual(["…", "a | b", "yes", "no", "…", "…", "…", "0"]);
});

test("saving drops what was left empty, and only that", () => {
  expect(
    normalise({
      all: [
        { all: [] },
        { any: [] },
        { not: is("tag", "has_any", [" hold ", " "]) },
        is("variable", "equals", "web", { key: " role " }),
        is("product", "exists", "left over"),
        is("boot_count", "between", [0, 3]),
        is("vendor", "equals", "Example", { key: null }),
      ],
    }),
  ).toEqual({
    all: [
      { any: [] },
      { not: is("tag", "has_any", ["hold"]) },
      is("variable", "equals", "web", { key: "role" }),
      { fact: "product", op: "exists" },
      is("boot_count", "between", [0, 3]),
      is("vendor", "equals", "Example"),
    ],
  });
});

test.each([
  [is("time", "between", "22:00-06:00"), { value: ["22:00", "06:00"] }],
  [is("time", "between", "22:00 – 06:00"), { value: ["22:00", "06:00"] }],
  [is("time", "between", { from: "22:00", to: "06:00" }), { value: ["22:00", "06:00"] }],
  [is("time", "between", ["22:00", "06:00"]), { value: ["22:00", "06:00"] }],
  [is("boot_count", "lte", "3"), { value: 3 }],
  [is("boot_count", "between", { from: "1", to: 4 }), { value: [1, 4] }],
  [is("known", "is", "yes"), { value: true }],
  [is("known", "is", "true"), { value: true }],
  [is("known", "is", true), { value: true }],
  [is("known", "is", "no"), { value: false }],
  [is("weekday", "in", "Monday"), { value: ["mon"] }],
  [is("weekday", "in", ["Tues", "weekends", "WEEKDAY"]), { value: ["tue", "weekend", "weekday"] }],
  [is("device_class", "in", "Physical"), { value: ["physical"] }],
  [is("device_class", "equals", ["Physical"]), { value: "physical" }],
  [is("device_class", "equals", ["physical", "virtual"]), { op: "in", value: ["physical", "virtual"] }],
  [is("device_class", "not_equals", ["physical", "virtual"]), { op: "not_in", value: ["physical", "virtual"] }],
  [is("product", "glob", ["Rack*"]), { value: ["Rack*"] }],
  [is("newer", "resembles", "x"), { value: "x" }],
])("%j is what the boxes hold", (node, change) => {
  expect(editable(node)).toEqual({ ...node, ...change });
  expect(editable({ any: [{ not: node }] })).toEqual({ any: [{ not: { ...node, ...change } }] });
});

test("an operator from a newer server still has a name, and a copy is a copy", () => {
  expect(opSpec("resembles")).toEqual({ label: "resembles", value: "", takes_value: true });
  const tree = { all: [{ fact: "known" }] };
  expect(clone(tree)).toEqual(tree);
  expect(clone(tree).all[0]).not.toBe(tree.all[0]);
});
