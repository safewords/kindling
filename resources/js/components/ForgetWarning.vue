<script setup>
/** What forgetting a machine does: said the same way for one as for forty. */
defineProps({ many: { type: Boolean, default: false } });
</script>

<template>
  <p>
    {{ many ? "Their history, pins, one-shots and tags are" : "Its history, pin, one-shot and tags are" }} deleted. This cannot
    be undone.
  </p>
  <p class="text-amber-200">
    <b>{{ many ? "Each one counts as new again." : "It counts as new again." }}</b>
    If a rule installs an operating system on new machines, the next boot starts that install and erases
    everything on {{ many ? "their" : "its" }} disks.
  </p>
</template>
