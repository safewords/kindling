<script setup>
import { computed, ref } from "vue";
import { words } from "../lib/format.js";
import { factSpec, valueKind } from "../lib/schema.js";

/**
 * The value box of one test. Which box depends on the fact and the operator —
 * a list of patterns, a number, a yes/no, a window of the day, a set of
 * choices — and all of that comes from the schema, so this file never names
 * a fact.
 */
const props = defineProps({
  fact: { type: String, required: true },
  op: { type: String, required: true },
  modelValue: { type: null, default: null },
  /** What the box is for, when the fact's own name does not say it: "Add tags". */
  label: { type: String, default: "" },
});
const emit = defineEmits(["update:modelValue"]);

const spec = computed(() => factSpec(props.fact));
const kind = computed(() => {
  const usual = valueKind(props.fact, props.op);
  // "Is" takes several values too, and one box would run them together.
  return usual === "text" && Array.isArray(props.modelValue) ? "list" : usual;
});
const draft = ref("");
const entry = ref(null);
const name = computed(() => props.label || spec.value.label);

const list = computed(() => {
  const v = props.modelValue;
  if (Array.isArray(v)) return v;
  if (v === null || v === undefined || v === "") return [];
  return [v];
});

function set(value) {
  emit("update:modelValue", value);
}

/** Commas and Enter both end an item — people paste lists either way. */
function commit() {
  const items = words(draft.value).filter((i) => !list.value.includes(i));
  if (items.length) set([...list.value, ...items]);
  draft.value = "";
}

function onKey(event) {
  if (event.key === "Enter" || event.key === ",") {
    event.preventDefault();
    commit();
  } else if (event.key === "Backspace" && !draft.value && list.value.length) {
    set(list.value.slice(0, -1));
  }
}

function remove(item) {
  set(list.value.filter((i) => i !== item));
  // Its button has gone with it.
  entry.value.focus();
}

/** An emptied number box is empty, not nought: a rule on 0 boots is a real rule. */
const number = (text) => (text === "" ? null : Number(text));

const toggle = (choice) =>
  set(list.value.includes(choice) ? list.value.filter((c) => c !== choice) : [...list.value, choice]);

const setPair = (index, value) => {
  const next = [...props.modelValue];
  next[index] = value;
  set(next);
};

const box =
  "rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-slate-200 focus:border-sky-500/60";
</script>

<template>
  <span v-if="kind === 'none'" class="text-xs italic text-slate-600">no value needed</span>

  <div
    v-else-if="kind === 'list'"
    class="flex min-w-0 grow basis-32 flex-wrap items-center gap-1 rounded border border-slate-700 bg-slate-950 px-1.5 py-1 focus-within:border-sky-500/60"
  >
    <span
      v-for="item in list"
      :key="item"
      class="inline-flex min-w-0 items-center gap-1 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-xs text-slate-200"
    >
      <span class="min-w-0 break-all">{{ item }}</span>
      <button class="-my-0.5 -mr-1 min-h-6 min-w-6 shrink-0 text-slate-400 hover:text-rose-400" :aria-label="`Remove ${item}`" @click="remove(item)">×</button>
    </span>
    <input
      ref="entry"
      v-model="draft"
      :aria-label="`${name}: type one and press Enter, or several with commas`"
      :placeholder="list.length ? 'or…' : spec.example"
      class="w-12 min-w-0 flex-1 bg-transparent px-1 font-mono text-xs text-slate-200 placeholder:text-slate-600"
      @keydown="onKey"
      @blur="commit"
    />
  </div>

  <input
    v-else-if="kind === 'text'"
    :value="modelValue"
    :aria-label="name"
    :placeholder="spec.example"
    :class="[box, 'min-w-0 flex-1']"
    @input="set($event.target.value)"
  />

  <input
    v-else-if="kind === 'number'"
    type="number"
    :value="modelValue"
    :aria-label="name"
    :class="[box, 'w-28']"
    @input="set(number($event.target.value))"
  />

  <div v-else-if="kind === 'range'" class="flex items-center gap-2">
    <input type="number" :value="modelValue[0]" :aria-label="`${name}, from`" :class="[box, 'w-20']" @input="setPair(0, number($event.target.value))" />
    <span class="text-xs text-slate-500">and</span>
    <input type="number" :value="modelValue[1]" :aria-label="`${name}, to`" :class="[box, 'w-20']" @input="setPair(1, number($event.target.value))" />
  </div>

  <div v-else-if="kind === 'window'" class="flex flex-wrap items-center gap-2">
    <input type="time" :value="modelValue[0]" :aria-label="`${name}, from`" :class="box" @input="setPair(0, $event.target.value)" />
    <span class="text-xs text-slate-500">to</span>
    <input type="time" :value="modelValue[1]" :aria-label="`${name}, to`" :class="box" @input="setPair(1, $event.target.value)" />
  </div>

  <div v-else-if="kind === 'bool'" role="group" :aria-label="name" class="flex rounded border border-slate-700 text-xs">
    <button
      v-for="option in [true, false]"
      :key="String(option)"
      class="px-3 py-1"
      :aria-pressed="modelValue === option"
      :class="modelValue === option ? 'bg-sky-500/20 text-sky-200' : 'text-slate-400 hover:bg-slate-800'"
      @click="set(option)"
    >
      {{ option ? "yes" : "no" }}
    </button>
  </div>

  <select
    v-else-if="kind === 'choice'"
    :value="modelValue"
    :aria-label="name"
    :class="box"
    @change="set($event.target.value)"
  >
    <option v-for="choice in spec.choices" :key="choice" :value="choice">{{ choice }}</option>
  </select>

  <div v-else role="group" :aria-label="name" class="flex flex-wrap gap-1">
    <button
      v-for="choice in spec.choices"
      :key="choice"
      class="rounded border px-2 py-0.5 font-mono text-xs"
      :aria-pressed="list.includes(choice)"
      :class="
        list.includes(choice)
          ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
          : 'border-slate-700 text-slate-400 hover:border-slate-500 hover:text-slate-300'
      "
      @click="toggle(choice)"
    >
      {{ choice }}
    </button>
  </div>
</template>
