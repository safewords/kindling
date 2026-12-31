<script setup>
/** A load that failed: what is missing, the server's own words for why, and a way to ask again. */
defineProps({
  /** "the machines", as it reads in "Could not load the machines." */
  what: { type: String, required: true },
  error: { type: Error, required: true },
});
const emit = defineEmits(["retry"]);
</script>

<template>
  <div
    role="alert"
    class="flex flex-wrap items-center gap-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
  >
    <div class="min-w-0 flex-1">
      <p class="font-semibold">Could not load {{ what }}.</p>
      <p class="mt-1 break-words">{{ error.message }}</p>
    </div>
    <button class="rounded-md border border-rose-400/50 px-3 py-1.5 text-xs hover:bg-rose-400/10" @click="emit('retry')">
      Try again
    </button>
  </div>
</template>
