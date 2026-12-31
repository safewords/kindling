<script setup>
import { RouterLink } from "vue-router";
import { ago, eventTone, exact } from "../lib/format.js";

/** Rows of the boot log, newest first. An `empty` slot says what no rows means here. */
defineProps({
  rows: { type: Array, required: true },
  /** What the table is, for a screen reader. */
  label: { type: String, required: true },
  /** Leave out the machine, on a page that is about one. */
  machine: { type: Boolean, default: true },
  /** Which rule chose, and on whose say-so. */
  decision: { type: Boolean, default: true },
  /** Ids that came over the live feed, to highlight. */
  arrived: { type: Set, default: () => new Set() },
});
</script>

<template>
  <div role="region" tabindex="0" :aria-label="label" class="relative overflow-x-auto rounded-xl border border-slate-800">
    <table class="w-full text-sm">
      <thead class="bg-slate-900/80 text-left text-xs tracking-wider text-slate-500 uppercase">
        <tr>
          <th class="px-4 py-2 font-semibold">When</th>
          <th v-if="machine" class="px-3 py-2 font-semibold">Machine</th>
          <th class="px-3 py-2 font-semibold">What</th>
          <th class="px-3 py-2 font-semibold">Profile</th>
          <th v-if="decision" class="px-3 py-2 font-semibold">From</th>
          <th v-if="decision" class="px-3 py-2 font-semibold">Rule</th>
          <th class="px-4 py-2 font-semibold">Detail</th>
        </tr>
      </thead>
      <tbody>
        <tr v-if="!rows.length">
          <td colspan="7" class="px-4 py-10 text-center text-slate-500"><slot name="empty" /></td>
        </tr>
        <tr
          v-for="row in rows"
          :key="row.id"
          class="border-t border-slate-800/60 align-top hover:bg-slate-900/40"
          :class="{ arrived: arrived.has(row.id) }"
        >
          <td class="px-4 py-1.5 text-xs whitespace-nowrap text-slate-500">
            <time :datetime="row.at" :title="exact(row.at)">{{ ago(row.at) }}</time>
          </td>
          <td v-if="machine" class="px-3 py-1.5 whitespace-nowrap">
            <!-- TFTP carries no hardware address, so a read from an address
                 this server cannot match to a machine is logged as one. -->
            <span v-if="row.mac.startsWith('ip:')" class="font-mono text-xs text-slate-600" title="TFTP has no field for a hardware address">{{ row.mac }}</span>
            <RouterLink v-else :to="`/devices/${row.mac}`" class="font-mono text-xs text-slate-300 hover:text-sky-300">{{ row.mac }}</RouterLink>
          </td>
          <td class="px-3 py-1.5 text-xs" :class="eventTone(row.kind)">{{ row.kind }}</td>
          <td class="px-3 py-1.5 font-mono text-xs whitespace-nowrap text-slate-400">{{ row.profile || "—" }}</td>
          <td v-if="decision" class="px-3 py-1.5 text-xs text-slate-500">{{ row.source || "—" }}</td>
          <td v-if="decision" class="px-3 py-1.5 font-mono text-xs whitespace-nowrap text-slate-600">{{ row.rule || "—" }}</td>
          <td class="w-full min-w-56 px-4 py-1.5 text-xs wrap-anywhere text-slate-500">{{ row.detail }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
