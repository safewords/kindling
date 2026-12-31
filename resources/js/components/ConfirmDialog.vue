<script setup>
import Modal from "./Modal.vue";

/**
 * "Are you sure", said properly: the title names the thing, the body says what
 * happens to it, the button says what it does. Cancel has the keyboard, so a
 * stray Enter changes nothing.
 */
defineProps({
  /** A question that names the thing: "Delete the rule image-new-machines?" */
  title: { type: String, required: true },
  /** What the button does: "Delete rule". Left out when there is nothing to do but close. */
  action: { type: String, default: "" },
  danger: { type: Boolean, default: false },
  busy: { type: Boolean, default: false },
});
const emit = defineEmits(["close", "confirm"]);
</script>

<template>
  <Modal role="alertdialog" :title="title" @close="emit('close')">
    <div class="space-y-2 text-sm text-slate-300">
      <slot />
    </div>

    <template #actions>
      <button autofocus class="rounded-lg px-3 py-1.5 text-sm text-slate-300 hover:text-slate-100" @click="emit('close')">
        {{ action ? "Cancel" : "Close" }}
      </button>
      <button
        v-if="action"
        class="rounded-lg px-3 py-1.5 text-sm font-semibold text-slate-950 disabled:opacity-50"
        :class="danger ? 'bg-rose-400 hover:bg-rose-300' : 'bg-amber-400 hover:bg-amber-300'"
        :disabled="busy"
        @click="emit('confirm')"
      >
        {{ busy ? "Working…" : action }}
      </button>
    </template>
  </Modal>
</template>
