<script setup>
import { computed, useId, useSlots } from "vue";

/**
 * A label, its control, and the hint or the problem under it, tied together.
 *
 *     <Field v-slot="field" label="Name" hint="Letters and digits.">
 *       <input v-bind="field" v-model="name" />
 *     </Field>
 *
 * A hint with markup in it goes in the `hint` slot.
 */
const props = defineProps({
  label: { type: String, required: true },
  hint: { type: String, default: "" },
  error: { type: String, default: "" },
});
const slots = useSlots();
const id = useId();

const field = computed(() => ({
  id,
  "aria-describedby": props.error || props.hint || slots.hint ? `${id}-hint` : undefined,
  "aria-invalid": props.error ? "true" : undefined,
}));
</script>

<template>
  <div class="min-w-0">
    <label :for="id" class="block text-xs tracking-wide text-slate-500 uppercase">{{ label }}</label>
    <slot v-bind="field" />
    <p v-if="error" :id="`${id}-hint`" class="mt-1 text-xs text-rose-300">{{ error }}</p>
    <p v-else-if="hint || $slots.hint" :id="`${id}-hint`" class="mt-1 text-xs text-slate-600">
      <slot name="hint">{{ hint }}</slot>
    </p>
  </div>
</template>
