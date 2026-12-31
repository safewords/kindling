<script setup>
import { computed } from "vue";
import ConditionNode from "./ConditionNode.vue";
import { describe } from "../lib/schema.js";

/**
 * A whole condition, edited as a tree of boxes, with the sentence it amounts
 * to underneath.
 *
 * What it edits is always a group, so there is always somewhere to add the
 * next condition.
 */
const props = defineProps({
  modelValue: { type: Object, required: true },
  /** Words for the empty state, e.g. "No exceptions". */
  emptyHint: { type: String, default: "" },
});
const emit = defineEmits(["update:modelValue"]);

const sentence = computed(() => describe(props.modelValue));
</script>

<template>
  <div class="space-y-2">
    <ConditionNode
      :node="modelValue"
      root
      @replace="(next) => emit('update:modelValue', next)"
    />
    <p class="rounded-md bg-slate-950/60 px-3 py-2 text-xs text-slate-400">
      <span class="text-slate-600">Reads as:</span>
      {{ (modelValue.all?.length === 0 && emptyHint) || sentence }}
    </p>
  </div>
</template>
