<script setup>
/** Somebody else changed what is being edited. Never loaded underneath the person editing. */
defineProps({
  /** The button: what taking their change does to the work on this screen. */
  action: { type: String, required: true },
});
const emit = defineEmits(["load"]);
</script>

<template>
  <div
    role="alert"
    class="flex flex-wrap items-center gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-100"
  >
    <div class="min-w-48 flex-1"><slot /></div>
    <button class="rounded-md border border-amber-400/50 px-3 py-1.5 text-xs hover:bg-amber-400/10" @click="emit('load')">
      {{ action }}
    </button>
  </div>
</template>
