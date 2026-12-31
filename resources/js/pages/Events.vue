<script setup>
import { computed, onMounted, ref } from "vue";
import EventTable from "../components/EventTable.vue";
import LoadFailed from "../components/LoadFailed.vue";
import { api } from "../lib/api.js";
import { mergeLog } from "../lib/format.js";
import { useLive } from "../lib/live.js";
import { useQuery } from "../lib/query.js";
import { focusHeading } from "../lib/router.js";

/** As many rows as the first load asks for; the oldest fall off the end. */
const KEEP = 300;

const events = ref([]);
const loading = ref(true);
const failed = ref(null);
const filters = useQuery({ kind: "" });
const follow = ref(true);
/** Rows that arrived while paused, so unpausing can say how many. */
const held = ref(0);
/** Ids that came over the feed rather than with the page, to highlight. */
const arrived = new Set();

const KINDS = [
  ["", "everything"],
  ["offer", "offers"],
  ["tftp", "TFTP reads"],
  ["http", "HTTP reads"],
  ["script", "scripts served"],
  ["refused", "refusals"],
];

/** One the address made up is the same as none. */
const kind = computed(() => KINDS.find(([value]) => value === filters.kind) || KINDS[0]);

function showEverything() {
  filters.kind = "";
  // The button that was pressed goes away.
  focusHeading();
}

/** `quiet` is for a refresh nobody asked for: what is on screen is still the last known. */
async function load({ quiet = false } = {}) {
  if (!quiet) loading.value = true;
  try {
    const log = await api.events({ limit: KEEP });
    events.value = mergeLog(events.value, log.data, KEEP);
    held.value = 0;
    failed.value = null;
    arrived.clear();
  } catch (e) {
    if (loading.value) failed.value = e;
  }
  loading.value = false;
}

const visible = computed(() =>
  kind.value[0] ? events.value.filter((e) => e.kind === kind.value[0]) : events.value,
);

useLive({
  event: (row) => {
    // Paused means the table holds still while somebody reads it. The rows are
    // not kept, only counted: unpausing loads the log, which is the truth and
    // is already in order.
    if (!follow.value) {
      held.value += 1;
      return;
    }
    // A row already here (the load and the message crossed) is not doubled.
    if (events.value.some((e) => e.id === row.id)) return;
    arrived.add(row.id);
    events.value.unshift(row);
    if (events.value.length > KEEP) events.value.splice(KEEP);
  },
  resync: () => follow.value && load({ quiet: true }),
});

// Always loaded again, not only when rows were counted: a connection lost while
// paused counts nothing.
const toggleFollow = () => follow.value && load({ quiet: true });

onMounted(() => load());
</script>

<template>
  <div class="space-y-4">
    <h1 class="text-lg font-semibold text-slate-100">Boot log</h1>

    <div class="flex flex-wrap items-center gap-3">
      <div role="group" aria-label="Show" class="flex flex-wrap gap-1">
        <button
          v-for="[value, label] in KINDS"
          :key="value"
          class="rounded-full border px-2.5 py-1 text-xs transition-colors"
          :aria-pressed="kind[0] === value"
          :class="
            kind[0] === value
              ? 'border-sky-400/50 bg-sky-400/15 text-sky-200'
              : 'border-slate-700 text-slate-400 hover:border-slate-600'
          "
          @click="filters.kind = value"
        >
          {{ label }}
        </button>
      </div>

      <div class="ml-auto flex items-center gap-2 text-xs text-slate-400">
        <span role="status" class="text-sky-300">{{ !follow && held ? `${held} new` : "" }}</span>
        <label class="flex min-h-6 items-center gap-2">
          <input v-model="follow" type="checkbox" class="size-6 accent-sky-400" @change="toggleFollow" />
          follow
        </label>
      </div>
    </div>

    <p class="text-sm text-slate-500">
      One row per thing that happened: an offer, a file fetched, a script served, a refusal. A
      refusal is often the <i>correct</i> outcome: a machine the policy was told to leave alone.
      The newest {{ KEEP }} rows are shown.
    </p>

    <LoadFailed v-if="failed" what="the boot log" :error="failed" @retry="load()" />
    <p v-else-if="loading" class="py-10 text-center text-slate-500">Loading…</p>
    <EventTable v-else label="Boot log" :rows="visible" :arrived="arrived">
      <template #empty>
        <template v-if="kind[0]">
          No {{ kind[1] }} among the newest {{ KEEP }} rows.
          <button class="text-sky-300 underline" @click="showEverything">Show everything</button>
        </template>
        <template v-else>Nothing has asked to boot yet. A row appears here the moment something does.</template>
      </template>
    </EventTable>
  </div>
</template>
