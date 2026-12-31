<script setup>
/** Every rule in order, and why it did or did not fire for one machine. */
defineProps({
  /** `trace` from `POST /api/rules/test`. */
  trace: { type: Array, required: true },
});
</script>

<template>
  <table class="w-full text-xs">
    <thead class="sr-only">
      <tr>
        <th>Rule</th>
        <th>Outcome</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="entry in trace" :key="entry.rule" class="border-t border-slate-800/60">
        <td class="py-1 pr-4 align-top font-mono break-all text-slate-300 sm:w-64">{{ entry.rule }}</td>
        <td class="py-1 text-slate-500">
          <span v-if="entry.outcome === 'matched'" class="text-emerald-400">
            matched<template v-if="entry.profile"> → {{ entry.profile }}</template>
            <template v-else> (tags and variables only)</template>
            <template v-if="entry.superseded">, but an earlier rule had chosen</template>
            <template v-if="entry.stopped">, stops here</template>
          </span>
          <span v-else-if="entry.outcome === 'no-match'">no match: {{ entry.detail || entry.field }}</span>
          <span v-else-if="entry.outcome === 'excluded'" class="text-amber-400">matched, but excluded by its exception</span>
          <span v-else>turned off</span>
        </td>
      </tr>
    </tbody>
  </table>
</template>
