<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref, useId } from "vue";
import { dialogs } from "../lib/dialogs.js";
import { useLeaveGuard } from "../lib/leave.js";
import { focusHeading } from "../lib/router.js";

/**
 * Every dialog, on the browser's own `<dialog>`: it keeps the keyboard inside,
 * makes the page behind it inert, and gives the focus back when it closes.
 *
 * Something inside with `autofocus` gets the keyboard first; otherwise the
 * title does, so a screen reader starts by saying what opened.
 */
const props = defineProps({
  title: { type: String, required: true },
  subtitle: { type: String, default: "" },
  wide: { type: Boolean, default: false },
  /** There is work in here that closing would lose, so ask first. */
  unsaved: { type: Boolean, default: false },
  role: { type: String, default: "dialog" },
});

const emit = defineEmits(["close"]);

const dialog = ref(null);
const heading = ref(null);
const keepButton = ref(null);
const asking = ref(false);
const id = useId();
let before = null;

onMounted(() => {
  dialog.value.showModal();
  dialogs.push(dialog.value);
  if (!dialog.value.querySelector("[autofocus]")) heading.value.focus();
});

onBeforeUnmount(() => {
  dialogs.splice(dialogs.indexOf(dialog.value), 1);
  dialog.value.close();
  // What opened it may be gone: the row it deleted, usually.
  nextTick(() => document.activeElement === document.body && focusHeading());
});

/** Escape, the backdrop, ✕ and Cancel all come through here. */
async function leave() {
  if (!props.unsaved) return emit("close");
  if (asking.value) return keep();
  before = document.activeElement;
  asking.value = true;
  await nextTick();
  keepButton.value.focus();
}

async function keep() {
  asking.value = false;
  await nextTick();
  (before.isConnected ? before : heading.value).focus();
}

// Back, with work in here: the same question, and the page stays where it is.
useLeaveGuard(
  () => props.unsaved,
  () => {
    if (!asking.value) leave();
    return false;
  },
);

// Only a press that starts on the backdrop closes: one that starts on text and
// ends out there is somebody selecting it.
let pressedOutside = false;
</script>

<template>
  <dialog
    ref="dialog"
    :role="role"
    :aria-labelledby="`${id}-title`"
    :aria-describedby="subtitle ? `${id}-subtitle` : undefined"
    class="m-0 h-full max-h-none w-full max-w-none overflow-y-auto bg-transparent p-4 text-slate-200 backdrop:bg-slate-950/70 backdrop:backdrop-blur-sm"
    @keydown.esc.prevent.stop="leave"
    @cancel.prevent="leave"
    @mousedown="pressedOutside = $event.target === dialog"
    @click.self="pressedOutside && leave()"
  >
    <div
      class="rise mx-auto my-4 w-full rounded-xl border border-slate-700 bg-slate-900 shadow-2xl shadow-black/60 sm:my-8"
      :class="wide ? 'max-w-4xl' : 'max-w-xl'"
    >
      <header class="flex items-start gap-4 border-b border-slate-800 px-5 py-4">
        <div class="min-w-0 flex-1">
          <h2 :id="`${id}-title`" ref="heading" tabindex="-1" class="text-sm font-semibold break-words text-slate-100">{{ title }}</h2>
          <p v-if="subtitle" :id="`${id}-subtitle`" class="mt-0.5 text-xs text-slate-500">{{ subtitle }}</p>
        </div>
        <button
          class="-m-1 rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-slate-200"
          aria-label="Close"
          @click="leave"
        >
          ✕
        </button>
      </header>

      <div class="px-5 py-4">
        <slot />
      </div>

      <footer
        v-if="asking"
        role="group"
        aria-label="Close without saving?"
        class="flex flex-wrap items-center gap-2 border-t border-amber-500/40 bg-amber-500/10 px-5 py-3 text-sm text-amber-100"
      >
        <p class="mr-auto">Close without saving? What you changed here will be lost.</p>
        <button ref="keepButton" class="rounded-lg border border-amber-400/50 px-3 py-1.5 hover:bg-amber-400/10" @click="keep">
          Keep editing
        </button>
        <button class="rounded-lg bg-rose-400 px-3 py-1.5 font-semibold text-slate-950 hover:bg-rose-300" @click="emit('close')">
          Discard changes
        </button>
      </footer>
      <footer v-else-if="$slots.actions" class="flex flex-wrap justify-end gap-2 border-t border-slate-800 px-5 py-3">
        <slot name="actions" :leave="leave" />
      </footer>
    </div>
  </dialog>
</template>
