<script setup>
import { computed, onMounted, ref } from "vue";
import { RouterLink } from "vue-router";
import EventTable from "../components/EventTable.vue";
import LoadFailed from "../components/LoadFailed.vue";
import { api, session } from "../lib/api.js";
import { ago, exact, mergeLog } from "../lib/format.js";
import { coalesced, useLive } from "../lib/live.js";

/** How many rows "recent activity" shows. */
const RECENT = 12;

const health = ref(null);
/** How many machines are known, or null when that could not be read. */
const machines = ref(null);
/** Null when the log could not be read. */
const events = ref([]);
const loading = ref(true);
const failed = ref(null);

/**
 * The status answers when the database does not, and says so; the inventory
 * and the log are refused. So those two failing is not this page failing.
 */
const counters = () => Promise.all([api.status(), api.hosts({ per_page: 1 }).catch(() => null)]);
function show([status, inventory]) {
  health.value = status;
  machines.value = inventory && inventory.total;
  failed.value = null;
}

/** `quiet` is for a refresh nobody asked for: what is on screen is still the last known. */
async function load({ quiet = false } = {}) {
  if (!quiet) loading.value = true;
  try {
    const [counted, log] = await Promise.all([counters(), api.events({ limit: RECENT }).catch(() => null)]);
    show(counted);
    events.value = log && mergeLog(events.value || [], log.data, RECENT);
  } catch (e) {
    if (loading.value) failed.value = e;
  }
  loading.value = false;
}

/**
 * The counters, fetched again rather than counted here.
 *
 * A `host` message does not say whether the machine is new, and a counter
 * kept in the browser would drift the first time a message was missed. So a
 * change is a prompt to ask the server — coalesced, so a rack of forty
 * arriving at once costs a handful of requests rather than forty.
 */
const recount = coalesced(async () => {
  try {
    show(await counters());
  } catch {
    // Quiet: the connection indicator is already saying the server is gone.
  }
}, 750);

useLive({
  event: (row) => {
    const shown = events.value || [];
    if (!shown.some((e) => e.id === row.id)) events.value = [row, ...shown].slice(0, RECENT);
  },
  host: recount,
  "host.forgotten": recount,
  policy: recount,
  resync: () => load({ quiet: true }),
});

const reachable = computed(() => health.value?.inventory.status === "ok");

onMounted(() => load());
</script>

<template>
  <div class="space-y-6">
    <h1 class="text-lg font-semibold text-slate-100">Overview</h1>

    <LoadFailed v-if="failed" what="the state of this server" :error="failed" @retry="load()" />

    <!-- The one banner that is genuinely urgent: the file on disk is not what
         is running, so somebody's edit is not live. -->
    <div
      v-if="health?.rules.last_reload_error"
      class="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm"
    >
      <div class="font-semibold text-rose-200">
        The newest policy revision in the database does not load, so what is running is older than it.
      </div>
      <pre class="mt-2 break-words whitespace-pre-wrap font-mono text-xs text-rose-200">{{
        health.rules.last_reload_error.error
      }}</pre>
      <RouterLink to="/policy" class="mt-2 inline-block text-xs text-rose-300 underline">
        Open the policy editor
      </RouterLink>
    </div>

    <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <RouterLink
        to="/devices"
        class="rounded-xl border border-slate-800 bg-slate-900/40 px-4 py-3 transition-colors hover:border-slate-700"
      >
        <div class="text-2xl font-semibold tabular-nums">{{ machines ?? "—" }}</div>
        <div class="mt-0.5 text-xs uppercase tracking-wide text-slate-500">machines known</div>
      </RouterLink>

      <RouterLink
        to="/policy"
        class="rounded-xl border border-slate-800 bg-slate-900/40 px-4 py-3 transition-colors hover:border-slate-700"
      >
        <div class="text-2xl font-semibold tabular-nums">{{ health?.rules.rules ?? "—" }}</div>
        <div class="mt-0.5 text-xs uppercase tracking-wide text-slate-500">rules in force</div>
      </RouterLink>

      <RouterLink
        to="/policy"
        class="rounded-xl border border-slate-800 bg-slate-900/40 px-4 py-3 transition-colors hover:border-slate-700"
      >
        <div class="text-2xl font-semibold tabular-nums">{{ health?.rules.profiles ?? "—" }}</div>
        <div class="mt-0.5 text-xs uppercase tracking-wide text-slate-500">profiles</div>
      </RouterLink>

      <div class="rounded-xl border border-slate-800 bg-slate-900/40 px-4 py-3">
        <div class="text-2xl font-semibold" :class="!health ? '' : reachable ? 'text-emerald-400' : 'text-rose-400'">
          {{ !health ? "—" : reachable ? "healthy" : "degraded" }}
        </div>
        <div class="mt-0.5 text-xs uppercase tracking-wide text-slate-500">
          {{ !health ? (loading ? "asking the server" : "not known") : reachable ? "inventory reachable" : "inventory unreachable" }}
        </div>
      </div>
    </div>

    <!-- A database this server cannot reach does not stop machines booting;
         it stops it *explaining* them. Saying which is the difference between
         a page at 3am and a note in the morning. -->
    <div
      v-if="health && !reachable"
      class="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-100"
    >
      <b>The inventory is unreachable.</b> Machines still boot, because the policy does not depend on it,
      but nothing is being recorded and overrides are not being read.
      <span v-if="health.inventory_error" class="font-mono text-xs break-words">
        {{ health.inventory_error }}
      </span>
    </div>

    <div class="grid gap-6 lg:grid-cols-3">
      <section class="min-w-0 lg:col-span-2">
        <div class="mb-2 flex items-baseline justify-between">
          <h2 class="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Recent activity
          </h2>
          <RouterLink to="/events" class="text-xs text-slate-500 hover:text-slate-300">
            the whole log →
          </RouterLink>
        </div>

        <p v-if="loading && !health" class="py-8 text-center text-slate-500">Loading…</p>
        <EventTable v-else label="Recent activity" :rows="events || []" :decision="false">
          <template #empty>
            {{
              events && health
                ? "Nothing has booted through here yet. A machine appears the first time it asks."
                : "The boot log could not be read."
            }}
          </template>
        </EventTable>
      </section>

      <section class="space-y-4">
        <div>
          <h2 class="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
            This server
          </h2>
          <dl class="space-y-2 rounded-xl border border-slate-800 bg-slate-900/40 px-4 py-3 text-sm">
            <div class="flex justify-between gap-4">
              <dt class="text-slate-500">machines reach</dt>
              <dd class="font-mono text-xs text-slate-300">{{ session.server || "—" }}</dd>
            </div>
            <div class="flex justify-between gap-4">
              <dt class="text-slate-500">http</dt>
              <dd class="min-w-0 font-mono text-xs break-all text-slate-300">{{ session.base || "—" }}</dd>
            </div>
            <div class="flex justify-between gap-4">
              <dt class="text-slate-500">policy</dt>
              <dd class="font-mono text-xs text-slate-300">
                {{ health?.rules.revision ? `revision ${health.rules.revision}` : "—" }}
              </dd>
            </div>
            <div class="flex justify-between gap-4">
              <dt class="text-slate-500">loaded</dt>
              <dd class="text-xs text-slate-300" :title="exact(health?.rules.loaded_at)">
                {{ ago(health?.rules.loaded_at) }}
              </dd>
            </div>
            <div class="flex justify-between gap-4">
              <dt class="text-slate-500">version</dt>
              <dd class="font-mono text-xs text-slate-300">{{ session.version || "—" }}</dd>
            </div>
          </dl>
        </div>

        <div>
          <h2 class="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
            From a terminal
          </h2>
          <div class="space-y-1.5 rounded-xl border border-slate-800 bg-slate-900/40 px-4 py-3 font-mono text-xs break-words text-slate-400">
            <div><span class="text-slate-600">$</span> pxe pxe:doctor</div>
            <div><span class="text-slate-600">$</span> pxe pxe:test --mac=… --script</div>
            <div><span class="text-slate-600">$</span> pxe pxe:log --mac=…</div>
            <div><span class="text-slate-600">$</span> pxe pxe:pin --mac=… --profile=… --once</div>
          </div>
          <p class="mt-2 text-xs text-slate-600">
            Everything on these screens is on the JSON API too. Nothing here is browser-only.
          </p>
        </div>
      </section>
    </div>
  </div>
</template>
