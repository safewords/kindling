<script setup>
import { computed } from "vue";
import { dialogs } from "../lib/dialogs.js";
import { dismiss, hold, release, toasts } from "../lib/toast.js";

/** The notices in the corner, or in the corner of the dialog on top. */
const top = computed(() => dialogs.at(-1));

const TONES = {
  ok: "border-emerald-400/40 bg-emerald-950 text-emerald-200",
  info: "border-sky-400/40 bg-sky-950 text-sky-200",
  bad: "border-rose-400/40 bg-rose-950 text-rose-200",
};
</script>

<template>
  <Teleport :to="top" :disabled="!top">
    <div
      aria-live="polite"
      class="pointer-events-none fixed right-4 bottom-4 z-50 flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-2"
    >
      <div
        v-for="toast in toasts"
        :key="toast.id"
        :role="toast.tone === 'bad' ? 'alert' : undefined"
        class="rise pointer-events-auto rounded-lg border px-4 py-3 text-sm shadow-lg shadow-black/40"
        :class="TONES[toast.tone]"
        @mouseenter="hold(toast.id)"
        @mouseleave="release(toast.id)"
        @focusin="hold(toast.id)"
        @focusout="release(toast.id)"
      >
        <div class="flex items-start gap-3">
          <div class="min-w-0 flex-1">
            <div class="break-words">{{ toast.message }}</div>
            <pre
              v-if="toast.detail"
              tabindex="0"
              aria-label="Details"
              class="mt-2 max-h-40 overflow-auto font-mono text-xs break-words whitespace-pre-wrap"
            >{{ toast.detail }}</pre>
          </div>
          <button class="shrink-0" aria-label="Dismiss" @click="dismiss(toast.id)">✕</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
