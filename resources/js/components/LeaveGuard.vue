<script setup>
import { ref } from "vue";
import ConfirmDialog from "./ConfirmDialog.vue";
import { useLeaveGuard } from "../lib/leave.js";

/** Asks before a page with unsaved changes on it is left. Draws nothing until then. */
const props = defineProps({
  unsaved: { type: Boolean, required: true },
  /** The page, as it reads in "Leave Configuration without saving?" */
  page: { type: String, required: true },
});

/** Lets the waiting navigation go, or stops it. Null while nobody is leaving. */
const answer = ref(null);

useLeaveGuard(
  () => props.unsaved,
  () => {
    answer.value?.(false);
    return new Promise((resolve) => {
      answer.value = (go) => {
        answer.value = null;
        resolve(go);
      };
    });
  },
);
</script>

<template>
  <ConfirmDialog
    v-if="answer"
    :title="`Leave ${page} without saving?`"
    action="Leave and lose the changes"
    danger
    @close="answer(false)"
    @confirm="answer(true)"
  >
    <p>What you changed here has not been saved, and it will be lost.</p>
  </ConfirmDialog>
</template>
