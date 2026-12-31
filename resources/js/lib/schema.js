import { reactive } from "vue";
import { api } from "./api.js";

/**
 * What a condition can ask, as the server describes it.
 *
 * Fetched from `/api/policy/schema` rather than written out here: the server
 * is where facts and operators are defined and compiled, so a fact added there
 * appears in every editor without this file changing. Loaded once and shared.
 */
export const schema = reactive({ loaded: false, facts: [], operators: {}, profile_kinds: [], placeholders: [], architectures: [] });

let loading = null;

export function loadSchema() {
  if (!loading) {
    loading = api.policySchema().then((s) => {
      // The server names x64-uefi twice: two option 93 numbers mean it.
      Object.assign(schema, s, { architectures: [...new Set(s.architectures)], loaded: true });
      return schema;
    });
    loading.catch(() => (loading = null));
  }
  return loading;
}

export const factSpec = (name) => schema.facts.find((f) => f.name === name);
export const opSpec = (op) => schema.operators[op] || { label: op, value: "", takes_value: true };

/** Facts grouped for a picker, in the server's order. */
export function factGroups() {
  const groups = [];
  for (const fact of schema.facts) {
    let group = groups.find((g) => g.name === fact.group);
    if (!group) groups.push((group = { name: fact.group, facts: [] }));
    group.facts.push(fact);
  }
  return groups;
}

/** Which kind of editor a value needs. */
export function valueKind(fact, op) {
  const spec = factSpec(fact);
  if (!spec || !opSpec(op).takes_value) return "none";
  if (spec.type === "bool") return "bool";
  if (spec.type === "number") return op === "between" ? "range" : "number";
  if (spec.type === "time") return "window";
  if (spec.type === "choice" || spec.type === "weekday") {
    return op === "equals" || op === "not_equals" ? "choice" : "choices";
  }
  return op === "equals" || op === "not_equals" ? "text" : "list";
}

/** A sensible starting value for a fact and operator. */
export function defaultValue(fact, op) {
  const spec = factSpec(fact);
  switch (valueKind(fact, op)) {
    case "none":
      return null;
    case "bool":
      return spec.example !== "false";
    case "number":
      return Number(spec.example);
    case "range":
      return [0, 3];
    case "window":
      return ["22:00", "06:00"];
    case "choice":
      return spec.choices[0];
    case "text":
      return "";
    default:
      return [];
  }
}

export function newTest(fact = "vendor") {
  const spec = factSpec(fact);
  const op = spec.operators[0];
  return { fact, op, value: defaultValue(fact, op) };
}

const isGroup = (node) => ("all" in node || "any" in node || "not" in node);
export const always = () => ({ all: [] });

/** A condition tree in words — the same shape of sentence the server writes. */
export function describe(node) {
  if ("all" in node) {
    if (!node.all.length) return "anything";
    return node.all.map((c) => wrap(c, "all")).join(" and ");
  }
  if ("any" in node) {
    if (!node.any.length) return "nothing (an empty “any”)";
    return node.any.map((c) => wrap(c, "any")).join(" or ");
  }
  if ("not" in node) return `not ${wrap(node.not, "not")}`;

  const spec = factSpec(node.fact);
  const fact = node.key ? `${spec?.label || node.fact} “${node.key}”` : spec?.label || node.fact;
  const op = opSpec(node.op);
  if (!op.takes_value) return `${fact} ${op.label}`;
  return `${fact} ${op.label} ${showValue(node.value, /between$/.test(node.op) ? " and " : " | ")}`;
}

function wrap(node, parent) {
  const text = describe(node);
  if (isGroup(node) && !("not" in node) && Object.keys(node)[0] !== parent) {
    const children = node.all || node.any;
    if (children.length > 1) return `(${text})`;
  }
  return text;
}

export function showValue(value, between = " | ") {
  if (Array.isArray(value)) return value.length ? value.join(between) : "…";
  if (value === true) return "yes";
  if (value === false) return "no";
  if (value === "" || value === null || value === undefined) return "…";
  return String(value);
}

/** Tidy a tree for saving: collapse groups of one, drop empty values. */
export function normalise(node) {
  if ("all" in node || "any" in node) {
    const key = "all" in node ? "all" : "any";
    const children = node[key].map(normalise).filter((c) => !(("all" in c) && !c.all.length && key === "all"));
    return { [key]: children };
  }
  if ("not" in node) return { not: normalise(node.not) };
  const test = { fact: node.fact, op: node.op };
  if (node.key !== undefined && node.key !== null) test.key = String(node.key).trim();
  if (opSpec(node.op).takes_value) {
    let value = node.value;
    if (Array.isArray(value)) value = value.map((v) => (typeof v === "string" ? v.trim() : v)).filter((v) => v !== "");
    test.value = value;
  }
  return test;
}

/**
 * A stored condition with every value the way the editor's boxes hold it.
 *
 * The server takes more spellings than the boxes make: a rule written on the
 * command line may say `"22:00-06:00"`, `"yes"`, `"Monday"` or
 * `equals: ["a", "b"]`. A box that did not know one would show itself empty,
 * and saving would lose what the rule said.
 */
export function editable(node) {
  for (const key of ["all", "any"]) if (key in node) return { [key]: node[key].map(editable) };
  if ("not" in node) return { not: editable(node.not) };
  const { fact, value } = node;
  const type = factSpec(fact)?.type;
  const holding = (next) => ({ ...node, value: next });
  const listed = () => [value].flat().map((v) => String(v).trim().toLowerCase());

  switch (type) {
    case "time":
      return holding(typeof value === "string" ? value.split(/[-–]/).map((v) => v.trim()) : bounds(value));
    case "number":
      return holding(node.op === "between" ? bounds(value).map(Number) : Number(value));
    case "bool":
      return holding(value === true || ["true", "yes"].includes(value));
    case "weekday":
      return holding(listed().map((day) => (day.startsWith("week") ? day.replace(/s$/, "") : day.slice(0, 3))));
    case "choice": {
      const choices = listed();
      if (!/equals/.test(node.op)) return holding(choices);
      // "Is a or b" has one box; "is one of" has one for each.
      return choices.length === 1 ? holding(choices[0]) : { ...node, op: node.op === "equals" ? "in" : "not_in", value: choices };
    }
    default:
      return node;
  }
}
const bounds = (value) => (Array.isArray(value) ? value : [value.from, value.to]);

export const clone = (value) => JSON.parse(JSON.stringify(value));
