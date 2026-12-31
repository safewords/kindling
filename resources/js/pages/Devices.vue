<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { RouterLink } from "vue-router";
import Field from "../components/Field.vue";
import ForgetWarning from "../components/ForgetWarning.vue";
import LoadFailed from "../components/LoadFailed.vue";
import Modal from "../components/Modal.vue";
import ProfileChoice from "../components/ProfileChoice.vue";
import { api } from "../lib/api.js";
import { ago, count, deviceTone, exact, words } from "../lib/format.js";
import { coalesced, useLive } from "../lib/live.js";
import { useQuery } from "../lib/query.js";
import { notify } from "../lib/toast.js";

/** As many machines as are asked for at once. */
const PAGE = 500;

const rows = ref([]);
const total = ref(0);
const loading = ref(true);
const failed = ref(null);
/** The server does the search and the tag; the vendor and the arch narrow what it sent. */
const filters = useQuery({ search: "", tag: "", vendor: "", arch: "" });
const filtered = computed(() => Object.values(filters).some(Boolean));
/** Both of the "clear" buttons go away when they have been pressed. */
const searchBox = ref(null);
function clearFilters() {
  Object.assign(filters, { search: "", tag: "", vendor: "", arch: "" });
  searchBox.value.focus();
}
const facets = ref({ tags: [], vendors: [], arches: [] });
/** Null when the policy could not be read. */
const profiles = ref(null);
const profileList = () => api.policy().then((policy) => policy.profiles).catch(() => null);

const selected = ref(new Set());
const bulk = ref(null); // the open bulk dialog, or null
const bulkProfile = ref("");
const bulkTags = ref("");
const working = ref(false);

let debounce = null;

/** Machines first heard of over the feed, to highlight when they appear. */
const arrived = new Set();

/** `quiet` is for a refresh nobody asked for: what is on screen is still the last known. */
let loads = 0;
async function load({ quiet = false } = {}) {
  const mine = ++loads;
  if (!quiet) loading.value = true;
  try {
    const [inventory, facet, list] = await Promise.all([
      api.hosts({ search: filters.search.trim(), tag: filters.tag, per_page: PAGE }),
      api.facets(),
      profileList(),
    ]);
    // A slower answer to an older search must not replace a newer one.
    if (mine !== loads) return;
    rows.value = inventory.data;
    total.value = inventory.total;
    facets.value = facet;
    profiles.value = list;
    failed.value = null;
  } catch (e) {
    if (mine !== loads) return;
    // Not for a refresh nobody asked for, unless it overtook one that was.
    if (loading.value) failed.value = e;
  }
  loading.value = false;
}

watch(
  () => [filters.search, filters.tag],
  () => {
    clearTimeout(debounce);
    debounce = setTimeout(load, 220);
  },
);
watch(filters, () => arrived.clear());
onBeforeUnmount(() => clearTimeout(debounce));

onMounted(() => load());

/**
 * Load again, but not for every message in a burst.
 *
 * The server did the searching, the tag filter and the ordering, so a machine
 * this page has not got — new, or newly matching — is fetched rather than
 * guessed at: whether it belongs on this page is the server's question.
 */
const refresh = coalesced(() => load({ quiet: true }), 750);

/** The facet counts and the profile list, which any change can move. */
const refacet = coalesced(async () => {
  try {
    facets.value = await api.facets();
  } catch {
    // Quiet; the connection indicator already says so if the server is gone.
  }
}, 750);

useLive({
  host: (host) => {
    const index = rows.value.findIndex((h) => h.mac === host.mac);
    if (index === -1) {
      arrived.add(host.mac);
      refresh();
      return;
    }
    // Patched in place, where it is, rather than moved to the top by its new
    // `last_seen`. A row that jumped while somebody was reaching for its
    // checkbox would have them selecting its neighbour.
    rows.value.splice(index, 1, host);
    refacet();
    // Under a filter the change may have taken it out of the result (a tag
    // removed while filtering by that tag), and only the server can say.
    if (filters.search || filters.tag) refresh();
  },
  "host.forgotten": ({ mac }) => {
    rows.value = rows.value.filter((h) => h.mac !== mac);
    refresh();
  },
  policy: async () => {
    profiles.value = (await profileList()) ?? profiles.value;
  },
  resync: refresh,
});

const visible = computed(() =>
  rows.value.filter(
    (host) => (!filters.vendor || host.vendor === filters.vendor) && (!filters.arch || host.arch === filters.arch),
  ),
);

// A machine that is not on the screen should not stay selected and then be
// acted on without anybody seeing it.
watch(visible, (shown) => {
  selected.value = new Set(shown.map((h) => h.mac).filter((mac) => selected.value.has(mac)));
});

const allSelected = computed(
  () => visible.value.length > 0 && visible.value.every((h) => selected.value.has(h.mac)),
);

function toggleAll() {
  const next = new Set(selected.value);
  if (allSelected.value) visible.value.forEach((h) => next.delete(h.mac));
  else visible.value.forEach((h) => next.add(h.mac));
  selected.value = next;
}

function toggle(mac) {
  const next = new Set(selected.value);
  next.has(mac) ? next.delete(mac) : next.add(mac);
  selected.value = next;
}

function clearSelection() {
  selected.value = new Set();
  searchBox.value.focus();
}

async function openBulk(action) {
  profiles.value ??= await profileList();
  bulkProfile.value = profiles.value?.[0]?.name || "";
  bulkTags.value = "";
  bulk.value = action;
}

const needsProfile = computed(() => ["pin", "once"].includes(bulk.value));
const needsTags = computed(() => ["tag", "untag"].includes(bulk.value));
const ready = computed(() => {
  if (needsProfile.value) return Boolean(bulkProfile.value);
  return !needsTags.value || words(bulkTags.value).length > 0;
});

async function runBulk() {
  working.value = true;
  try {
    const result = await api.bulk({
      macs: [...selected.value],
      action: bulk.value,
      profile: needsProfile.value ? bulkProfile.value : undefined,
      tags: words(bulkTags.value),
    });

    const refused = result.results.filter((r) => !r.ok);
    if (refused.length) {
      // Not transactional on purpose — these are independent machines — so
      // the report is per machine rather than one verdict.
      notify.bad(
        `${result.changed} of ${count(result.total, "machine")} changed.`,
        refused.map((f) => `${f.mac}: ${f.error}`).join("\n"),
      );
    } else {
      notify.ok(`${count(result.changed, "machine")} changed.`);
    }

    bulk.value = null;
    // The ones that were refused stay selected, to be tried again.
    selected.value = new Set(refused.map((f) => f.mac));
    await load({ quiet: true });
  } catch (e) {
    notify.error(e);
  } finally {
    working.value = false;
  }
}

const BULK_LABELS = {
  pin: "Pin to a profile",
  unpin: "Remove the pin",
  once: "Boot once",
  "clear-once": "Clear the one-shot",
  tag: "Add tags",
  untag: "Remove tags",
  forget: "Forget these machines",
};

const FACETS = [
  ["tag", "tags"],
  ["vendor", "vendors"],
  ["arch", "arches"],
];
</script>

<template>
  <div class="space-y-4">
    <h1 class="text-lg font-semibold text-slate-100">Machines</h1>

    <div class="flex flex-wrap items-center gap-3">
      <input
        ref="searchBox"
        v-model="filters.search"
        type="search"
        aria-label="Search by address, hostname, vendor, product or serial"
        placeholder="address, hostname, vendor, product or serial"
        class="w-full max-w-md rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2 text-sm focus:border-slate-600 sm:w-96"
      />
      <span role="status" class="text-xs text-slate-500">
        <template v-if="loading">Loading…</template>
        <template v-else-if="!failed">
          {{ visible.length === total ? count(total, "machine") : `${visible.length} of ${count(total, "machine")}` }}
        </template>
      </span>
      <button v-if="filtered" class="text-xs text-sky-300 hover:text-sky-200" @click="clearFilters">Clear filters</button>
      <button
        class="ml-auto rounded-lg border border-slate-800 px-3 py-2 text-xs text-slate-400 hover:border-slate-700 hover:text-slate-200"
        @click="load()"
      >
        Refresh
      </button>
    </div>
    <p v-if="total > rows.length && !loading" class="text-xs text-slate-500">
      Only the first {{ rows.length }} are listed here. Search to find one that is not.
    </p>

    <!-- Facets, counted by the server across the whole inventory rather than
         by the browser across the page it happens to be holding. -->
    <div class="flex flex-wrap gap-4 text-xs">
      <template v-for="[key, list] in FACETS" :key="key">
        <div v-if="facets[list].length" role="group" :aria-label="`Filter by ${key}`" class="flex min-w-0 flex-wrap items-center gap-1.5">
          <span class="text-slate-600">{{ key }}</span>
          <button
            v-for="facet in facets[list]"
            :key="facet.name"
            class="rounded-full border px-2 py-0.5 break-all transition-colors"
            :aria-pressed="filters[key] === facet.name"
            :class="
              filters[key] === facet.name
                ? 'border-sky-400/50 bg-sky-400/15 text-sky-200'
                : 'border-slate-700 text-slate-400 hover:border-slate-600'
            "
            @click="filters[key] = filters[key] === facet.name ? '' : facet.name"
          >
            {{ facet.name }} <span class="text-slate-500">{{ facet.count }}</span>
          </button>
        </div>
      </template>
    </div>

    <!-- The bulk bar only exists while something is selected, so it never
         sits there inviting a click on nothing. -->
    <div
      v-if="selected.size"
      role="group"
      aria-label="What to do with the selected machines"
      class="rise top-14 z-20 flex flex-wrap items-center gap-2 rounded-lg border border-sky-500/30 bg-sky-950 px-3 py-2 text-sm md:sticky"
    >
      <span role="status" class="font-medium text-sky-100">{{ selected.size }} selected</span>
      <div class="flex flex-wrap gap-1.5 sm:ml-2">
        <button
          v-for="(label, action) in BULK_LABELS"
          :key="action"
          class="rounded border px-2 py-1 text-xs"
          :class="
            action === 'forget'
              ? 'border-rose-400/40 text-rose-200 hover:bg-rose-400/15'
              : 'border-sky-400/30 text-sky-100 hover:bg-sky-400/15'
          "
          @click="openBulk(action)"
        >
          {{ label }}
        </button>
      </div>
      <button class="ml-auto text-xs text-sky-300 hover:text-sky-100" @click="clearSelection">Clear the selection</button>
    </div>

    <LoadFailed v-if="failed" what="the machines" :error="failed" @retry="load()" />
    <div v-else role="region" tabindex="0" aria-label="Machines" class="relative overflow-x-auto rounded-xl border border-slate-800">
      <table class="w-full text-sm">
        <thead class="bg-slate-900/80 text-left text-xs tracking-wider text-slate-500 uppercase">
          <tr>
            <th class="w-8 px-3 py-2">
              <input
                type="checkbox"
                aria-label="Select every machine listed"
                class="block size-6 accent-sky-400"
                :checked="allSelected"
                @change="toggleAll"
              />
            </th>
            <th class="px-3 py-2 font-semibold">Address</th>
            <th class="px-3 py-2 font-semibold">Vendor</th>
            <th class="px-3 py-2 font-semibold">Name</th>
            <th class="px-3 py-2 font-semibold">Arch</th>
            <th class="px-3 py-2 font-semibold">Last boot</th>
            <th class="px-3 py-2 font-semibold">Override</th>
            <th class="px-3 py-2 font-semibold">Tags</th>
            <th class="px-3 py-2 text-right font-semibold">Seen</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="!visible.length">
            <td colspan="9" class="px-4 py-10 text-center text-slate-500">
              <template v-if="loading">Loading…</template>
              <template v-else-if="filtered">No machines match. Clear the filters to see all of them.</template>
              <template v-else>
                No machines yet. They are recorded the first time they ask to boot; nothing here is declared by hand.
              </template>
            </td>
          </tr>

          <tr
            v-for="host in visible"
            :key="host.mac"
            class="border-t border-slate-800/70 hover:bg-slate-900/40"
            :class="[selected.has(host.mac) ? 'bg-sky-500/5' : '', { arrived: arrived.has(host.mac) }]"
          >
            <td class="px-3 py-2">
              <input
                type="checkbox"
                :aria-label="`Select ${host.mac}`"
                class="block size-6 accent-sky-400"
                :checked="selected.has(host.mac)"
                @change="toggle(host.mac)"
              />
            </td>
            <td class="px-3 py-2 whitespace-nowrap">
              <RouterLink :to="`/devices/${host.mac}`" class="font-mono text-xs text-slate-200 hover:text-sky-300">{{ host.mac }}</RouterLink>
            </td>
            <td class="px-3 py-2 whitespace-nowrap">
              <span class="rounded border px-1.5 py-0.5 text-xs" :class="deviceTone(host.device_class)">{{ host.vendor || "unknown" }}</span>
            </td>
            <td class="max-w-64 min-w-32 px-3 py-2 wrap-anywhere text-slate-300">{{ host.hostname || host.product || "—" }}</td>
            <td class="px-3 py-2 font-mono text-xs whitespace-nowrap text-slate-500">{{ host.arch || "—" }}</td>
            <td class="px-3 py-2 font-mono text-xs whitespace-nowrap text-slate-400">{{ host.last_profile || "—" }}</td>
            <td class="px-3 py-2 text-xs whitespace-nowrap">
              <span v-if="host.once_profile" class="rounded border border-amber-400/40 bg-amber-400/10 px-1.5 py-0.5 text-amber-200">
                once → {{ host.once_profile }}
              </span>
              <span v-else-if="host.pinned_profile" class="rounded border border-violet-400/40 bg-violet-400/10 px-1.5 py-0.5 text-violet-200">
                pinned → {{ host.pinned_profile }}
              </span>
              <span v-else class="text-slate-600">rules</span>
            </td>
            <td class="px-3 py-2">
              <span v-for="t in host.tags" :key="t" class="mr-1 inline-block rounded-full border border-slate-700 px-1.5 py-0.5 text-xs text-slate-400">
                {{ t }}
              </span>
              <span v-if="!host.tags.length" class="text-slate-600">—</span>
            </td>
            <td class="px-3 py-2 text-right text-xs whitespace-nowrap text-slate-500">
              <time :datetime="host.last_seen" :title="exact(host.last_seen)">{{ ago(host.last_seen) }}</time>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <Modal
      v-if="bulk"
      :role="bulk === 'forget' ? 'alertdialog' : 'dialog'"
      :title="BULK_LABELS[bulk]"
      :subtitle="count(selected.size, 'machine')"
      @close="bulk = null"
    >
      <div class="space-y-3 text-sm text-slate-300">
        <ul
          tabindex="0"
          aria-label="The machines this is about"
          class="max-h-32 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 font-mono text-xs"
        >
          <li v-for="mac in selected" :key="mac">{{ mac }}</li>
        </ul>

        <ProfileChoice
          v-if="needsProfile"
          v-model="bulkProfile"
          :profiles="profiles"
          :mode="bulk"
          :machines="count(selected.size, 'machine')"
          :many="selected.size > 1"
        />

        <Field v-else-if="needsTags" v-slot="field" label="Tags, separated by commas" hint="A rule can match on a machine's tags, so a tag can change what it boots.">
          <input
            v-bind="field"
            v-model="bulkTags"
            autofocus
            placeholder="hold, lab"
            class="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm focus:border-slate-500"
          />
        </Field>

        <ForgetWarning v-else-if="bulk === 'forget'" :many="selected.size > 1" />
        <p v-else>This removes the override and lets the rules decide again.</p>
      </div>

      <template #actions="{ leave }">
        <button class="rounded-lg px-3 py-1.5 text-sm text-slate-300 hover:text-slate-100" @click="leave">Cancel</button>
        <button
          class="rounded-lg px-3 py-1.5 text-sm font-semibold text-slate-950 disabled:opacity-50"
          :class="bulk === 'forget' ? 'bg-rose-400 hover:bg-rose-300' : 'bg-sky-400 hover:bg-sky-300'"
          :disabled="working || !ready || !selected.size"
          @click="runBulk"
        >
          {{ working ? "Working…" : BULK_LABELS[bulk] }}
        </button>
      </template>
    </Modal>
  </div>
</template>
