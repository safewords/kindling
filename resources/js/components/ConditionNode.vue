<script>
/**
 * A key per condition that follows it around. By position, removing the first
 * of two rows would leave what was half typed in it on the second.
 */
const keys = new WeakMap();
let lastKey = 0;
function keyOf(node) {
  const raw = toRaw(node);
  if (!keys.has(raw)) keys.set(raw, ++lastKey);
  return keys.get(raw);
}
</script>

<script setup>
import { computed, nextTick, ref, toRaw } from "vue";
import ValueInput from "./ValueInput.vue";
import { defaultValue, factGroups, factSpec, newTest, opSpec, valueKind } from "../lib/schema.js";

/**
 * One node of a condition tree: a group (`all` / `any`), a `not`, or a test.
 *
 * Recursive, because the tree is. A node edits its own fields in place and
 * asks its parent to `replace` or `remove` it when the change is to what kind
 * of node it is — wrapping a test in a `not`, turning a group into a test.
 */
defineOptions({ name: "ConditionNode" });

const props = defineProps({
  node: { type: Object, required: true },
  depth: { type: Number, default: 0 },
  root: { type: Boolean, default: false },
});
const emit = defineEmits(["replace", "remove"]);

const kind = computed(() =>
  "all" in props.node ? "all" : "any" in props.node ? "any" : "not" in props.node ? "not" : "test",
);
const children = computed(() => props.node[kind.value]);
const spec = computed(() => (kind.value === "test" ? factSpec(props.node.fact) : null));

// A button that takes itself off the page passes the keyboard on.
const addButton = ref(null);
const turnButton = ref(null);
async function become(node) {
  emit("replace", node);
  await nextTick();
  turnButton.value.focus();
}

// --- groups ---
function setMode(mode) {
  if (mode === kind.value) return;
  emit("replace", { [mode]: children.value });
}
const add = (child) => children.value.push(child);
function replaceChild(index, next) {
  // The same row, turned around: it keeps its place and the keyboard.
  keys.set(toRaw(next), keyOf(children.value[index]));
  children.value.splice(index, 1, next);
}
async function removeChild(index) {
  children.value.splice(index, 1);
  await nextTick();
  addButton.value.focus();
}

// --- tests ---
function setFact(fact) {
  const next = factSpec(fact);
  const node = props.node;
  node.fact = fact;
  if (!next.operators.includes(node.op)) node.op = next.operators[0];
  node.value = defaultValue(fact, node.op);
  if (next.keyed) node.key = "";
  else delete node.key;
}

function setOp(op) {
  const node = props.node;
  const before = valueKind(node.fact, node.op);
  const after = valueKind(node.fact, op);
  node.op = op;
  if (after === "none") delete node.value;
  // Keep what was typed when it still means something. "Is" takes several
  // values as well as one, so none is dropped on the way there and back.
  else if (before === "list" && after === "text") node.value = node.value.length > 1 ? node.value : (node.value[0] ?? "");
  else if (before === "text" && after === "list") node.value = [node.value].flat().filter(Boolean);
  else if (before !== after) node.value = defaultValue(node.fact, op);
}

const negate = () => become({ not: props.node });
const unwrap = () => become(props.node.not);

const tint = computed(() =>
  ["border-sky-500/30", "border-violet-500/30", "border-emerald-500/30", "border-amber-500/30"][props.depth % 4],
);
</script>

<template>
  <!-- A group -->
  <div
    v-if="kind === 'all' || kind === 'any'"
    class="rounded-lg border bg-slate-950/40 p-2.5"
    :class="tint"
  >
    <div class="mb-2 flex flex-wrap items-center gap-2 text-xs">
      <div role="group" aria-label="How the conditions below combine" class="flex rounded border border-slate-700">
        <button
          v-for="mode in ['all', 'any']"
          :key="mode"
          class="px-2 py-0.5"
          :aria-pressed="kind === mode"
          :class="kind === mode ? 'bg-slate-700 text-slate-100' : 'text-slate-400 hover:bg-slate-800'"
          @click="setMode(mode)"
        >
          {{ mode === "all" ? "all of" : "any of" }}
        </button>
      </div>
      <span class="text-slate-500">
        {{ kind === "all" ? "every condition below must hold" : "at least one condition below must hold" }}
      </span>
      <div class="ml-auto flex gap-1">
        <button ref="addButton" class="rounded px-1.5 py-0.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100" @click="add(newTest())">
          + condition
        </button>
        <button
          class="rounded px-1.5 py-0.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          @click="add({ [kind === 'all' ? 'any' : 'all']: [newTest()] })"
        >
          + group
        </button>
        <button
          v-if="!root"
          ref="turnButton"
          class="rounded px-1.5 py-0.5 text-slate-400 hover:text-amber-300"
          title="Turn this group around: it holds when this does not"
          aria-label="not: turn this group around"
          @click="negate"
        >
          not
        </button>
        <button v-if="!root" class="rounded px-1.5 py-0.5 text-slate-400 hover:text-rose-400" aria-label="Remove this group" @click="emit('remove')">
          ✕
        </button>
      </div>
    </div>

    <p v-if="!children.length" class="px-1 py-1 text-xs" :class="kind === 'all' ? 'text-amber-300' : 'text-rose-300'">
      {{
        kind === "all"
          ? "No conditions: this matches every machine."
          : "An empty “any” can never hold. Add a condition or remove the group."
      }}
    </p>

    <div class="space-y-1.5">
      <template v-for="(child, index) in children" :key="keyOf(child)">
        <div v-if="index > 0" class="pl-2 text-xs font-semibold uppercase tracking-wider text-slate-600">
          {{ kind === "all" ? "and" : "or" }}
        </div>
        <ConditionNode
          :node="child"
          :depth="depth + 1"
          @replace="(next) => replaceChild(index, next)"
          @remove="removeChild(index)"
        />
      </template>
    </div>
  </div>

  <!-- A negation -->
  <div v-else-if="kind === 'not'" class="flex items-start gap-2">
    <button
      ref="turnButton"
      class="mt-1.5 shrink-0 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-xs font-semibold uppercase tracking-wider text-amber-300 hover:bg-amber-500/20"
      title="Turn it back: it holds when this does"
      aria-label="not: turn this back"
      @click="unwrap"
    >
      not
    </button>
    <div class="min-w-0 flex-1">
      <ConditionNode :node="node.not" :depth="depth" @replace="(next) => (node.not = next)" @remove="emit('remove')" />
    </div>
  </div>

  <!-- A test -->
  <div v-else class="rounded-md border border-slate-800 bg-slate-900/60 px-2 py-1.5">
    <div class="flex flex-wrap items-center gap-1.5">
      <select
        :value="node.fact"
        aria-label="What to look at"
        class="max-w-full rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-xs text-slate-200"
        @change="setFact($event.target.value)"
      >
        <optgroup v-for="group in factGroups()" :key="group.name" :label="group.name">
          <option v-for="fact in group.facts" :key="fact.name" :value="fact.name">{{ fact.label }}</option>
        </optgroup>
      </select>

      <input
        v-if="spec.keyed"
        v-model="node.key"
        aria-label="Variable name"
        placeholder="name"
        class="w-24 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-slate-200"
      />

      <select
        :value="node.op"
        aria-label="How to compare it"
        class="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-xs text-slate-300"
        @change="setOp($event.target.value)"
      >
        <option v-for="op in spec.operators" :key="op" :value="op">{{ opSpec(op).label }}</option>
      </select>

      <ValueInput v-model="node.value" :fact="node.fact" :op="node.op" />

      <div class="ml-auto flex shrink-0 gap-0.5">
        <button ref="turnButton" class="rounded px-1.5 text-xs text-slate-400 hover:text-amber-300" title="Turn this around: it holds when this does not" aria-label="not: turn this around" @click="negate">not</button>
        <button class="rounded px-1.5 text-xs text-slate-400 hover:text-rose-400" title="Remove" aria-label="Remove this condition" @click="emit('remove')">✕</button>
      </div>
    </div>
    <p class="mt-1 text-xs leading-snug text-slate-600">
      <span
        v-if="spec.known_at !== 'always'"
        class="mr-1 rounded bg-amber-500/10 px-1 text-amber-300"
        :title="`Only known at the ${spec.known_at} stage`"
      >
        {{ spec.known_at }} only
      </span>
      {{ spec.help }}
      <span v-if="opSpec(node.op).takes_value"> Takes {{ opSpec(node.op).value }}.</span>
    </p>
  </div>
</template>
