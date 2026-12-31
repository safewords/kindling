<script setup>
import { computed, onMounted, ref, watch } from "vue";
import { RouterLink, useRouter } from "vue-router";
import ConfirmDialog from "../components/ConfirmDialog.vue";
import EventTable from "../components/EventTable.vue";
import ForgetWarning from "../components/ForgetWarning.vue";
import LoadFailed from "../components/LoadFailed.vue";
import Modal from "../components/Modal.vue";
import ProfileChoice from "../components/ProfileChoice.vue";
import RuleTrace from "../components/RuleTrace.vue";
import { api, ownWrite } from "../lib/api.js";
import { ago, count, deviceTone, exact, mergeLog, words } from "../lib/format.js";
import { coalesced, useLive } from "../lib/live.js";
import { focusHeading } from "../lib/router.js";
import { notify } from "../lib/toast.js";

/** As many events as the server sends with a machine. */
const KEEP = 50;

const props = defineProps({ mac: { type: String, required: true } });
const router = useRouter();

const host = ref(null);
const events = ref([]);
/** The load that failed, unless what failed is that there is no such machine. */
const failed = ref(null);
/** One change at a time: a second press is not a second change. */
const working = ref(false);
const profiles = ref([]);
const decision = ref(null);
const loading = ref(true);
const newTag = ref("");
const confirmForget = ref(false);
const choosing = ref(null); // 'pin' | 'once' | null
const chosen = ref("");

/** `quiet` keeps what is on screen while it loads — for a refresh nobody asked for. */
let loads = 0;
async function load({ quiet = false } = {}) {
  const mine = ++loads;
  if (!quiet) loading.value = true;
  try {
    const [detail, list] = await Promise.all([api.host(props.mac), profileList()]);
    // Overtaken by a newer load, for another machine perhaps.
    if (mine !== loads) return;
    events.value = mergeLog(quiet ? events.value : [], detail.events, KEEP);
    host.value = detail.host;
    profiles.value = list;
    failed.value = null;
    await predict();
  } catch (e) {
    if (mine !== loads) return;
    if (e.status === 404) host.value = failed.value = null;
    // Quiet: what is on screen is still the last known, and the header says
    // the server is gone.
    else if (loading.value) failed.value = e;
  }
  if (mine === loads) loading.value = false;
}

/** The profiles to choose from, or null when the policy could not be read. */
const profileList = () => api.policy().then((policy) => policy.profiles).catch(() => null);

/**
 * What this machine would boot if it asked right now.
 *
 * The same dry run `pxe:test` performs, against the real inventory row — so
 * the answer accounts for this machine's pins and tags rather than being a
 * generic preview. Nothing is written by it.
 */
let predictions = 0;
async function predict() {
  if (!host.value) return;
  const mine = ++predictions;
  let answer = null;
  try {
    answer = await api.test({
      mac: host.value.mac,
      arch: host.value.arch,
      product: host.value.product,
      manufacturer: host.value.manufacturer,
      serial: host.value.serial,
      hostname: host.value.hostname,
      client_ip: host.value.last_ip,
      uuid: host.value.uuid,
      asset: host.value.asset,
      stage: "ipxe",
    });
  } catch {
    // Said on the page, where the answer would have been.
  }
  if (mine === predictions) decision.value = answer;
}

/** Make one change and show the machine as it then is. True when it worked. */
async function act(fn, message) {
  if (working.value) return false;
  working.value = true;
  try {
    await fn();
    notify.ok(message);
    await load({ quiet: true });
    return true;
  } catch (e) {
    notify.error(e);
    return false;
  } finally {
    working.value = false;
  }
}

async function applyChoice() {
  const pinning = choosing.value === "pin";
  const done = await act(
    () => (pinning ? api.pin(props.mac, chosen.value) : api.once(props.mac, chosen.value)),
    pinning ? `Pinned to ${chosen.value}.` : `Next boot only: ${chosen.value}.`,
  );
  if (done) choosing.value = null;
}

const tagBox = ref(null);

async function addTag() {
  const tags = words(newTag.value);
  if (tags.length && (await act(() => api.tag(props.mac, tags), `Tagged ${tags.join(", ")}.`))) newTag.value = "";
}

async function removeTag(tag) {
  // Its button goes with it.
  if (await act(() => api.tag(props.mac, [], [tag]), `Removed ${tag}.`)) tagBox.value.focus();
}

/** Take the override off, whichever of the two it is. */
async function clearOverride() {
  const once = host.value.once_profile;
  const done = await act(
    () => (once ? api.clearOnce(props.mac) : api.unpin(props.mac)),
    once ? "One-shot cleared." : "Pin removed.",
  );
  if (done) focusHeading();
}

async function forget() {
  working.value = true;
  try {
    await api.forget(props.mac);
    notify.ok("Forgotten. Its next boot will look like a first sighting.");
    router.push("/devices");
  } catch (e) {
    notify.error(e);
    working.value = false;
  }
}

function closeDialogs() {
  choosing.value = null;
  confirmForget.value = false;
}

async function openChooser(kind) {
  profiles.value ??= await profileList();
  choosing.value = kind;
  // A pin can outlive the profile it names.
  const names = (profiles.value || []).map((p) => p.name);
  chosen.value = names.find((name) => name === host.value.pinned_profile) || names[0] || "";
}

const SEEN = [
  ["first_seen", "First seen"],
  ["last_seen", "Last seen"],
];

const FACTS = [
  ["vendor", "Vendor"],
  ["device_class", "Device class"],
  ["arch", "Architecture"],
  ["manufacturer", "Manufacturer"],
  ["product", "Product"],
  ["serial", "Serial"],
  ["asset", "Asset tag"],
  ["uuid", "SMBIOS UUID"],
  ["hostname", "Hostname"],
  ["last_ip", "Last address"],
];

/** The prediction depends on the row and on the policy; either changing re-asks. */
const repredict = coalesced(predict, 500);

/** Loose, because the address bar takes any spelling: 02-00-00-00-00-0A is this machine too. */
const bare = (mac) => mac.toLowerCase().replace(/[^0-9a-f]/g, "");
const isThis = (mac) => bare(mac) === bare(props.mac);

useLive({
  host: (row) => {
    if (!isThis(row.mac)) return;
    host.value = row;
    repredict();
  },
  event: (row) => {
    if (!isThis(row.mac) || events.value.some((e) => e.id === row.id)) return;
    events.value = [row, ...events.value].slice(0, KEEP);
  },
  "host.forgotten": ({ mac }) => {
    if (!isThis(mac)) return;
    // This tab's own "Forget" navigates away by itself; this is for somebody
    // else's, so the page does not go on showing a machine that is gone.
    if (ownWrite()) return;
    notify.info(`${mac} was forgotten elsewhere. Its next boot will look like a first sighting.`);
    closeDialogs();
    host.value = null;
  },
  policy: async () => {
    profiles.value = (await profileList()) ?? profiles.value;
    repredict();
  },
  resync: () => load({ quiet: true }),
});

const known = computed(() => host.value.boot_count > 0);
const overridden = computed(() => host.value.once_profile || host.value.pinned_profile);

watch(
  () => props.mac,
  () => {
    closeDialogs();
    newTag.value = "";
    load();
  },
);
onMounted(() => load());
</script>

<template>
  <div class="space-y-6">
    <div class="flex flex-wrap items-start gap-4">
      <div class="min-w-0 flex-1">
        <RouterLink to="/devices" class="text-xs text-slate-500 hover:text-slate-300">← machines</RouterLink>
        <h1 class="mt-1 font-mono text-xl break-all text-slate-100">{{ host?.mac || mac }}</h1>
        <p v-if="host && !loading && !failed" class="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-400">
          <span class="rounded border px-1.5 py-0.5 text-xs" :class="deviceTone(host.device_class)">{{ host.device_class }}</span>
          <span class="min-w-0 wrap-anywhere">{{ host.vendor || "unknown vendor" }}</span>
          <span v-if="host.product" class="min-w-0 wrap-anywhere text-slate-500">· {{ host.product }}</span>
          <span class="text-slate-600">·</span>
          <span :class="known ? 'text-slate-500' : 'text-emerald-400'">
            {{ known ? `${count(host.boot_count, "boot")} here` : "never booted here" }}
          </span>
        </p>
      </div>

      <div v-if="host && !loading && !failed" class="flex flex-wrap gap-2">
        <button class="rounded-lg border border-slate-700 px-3 py-1.5 text-sm text-slate-300 hover:border-slate-600" @click="openChooser('once')">
          Boot once…
        </button>
        <button class="rounded-lg border border-slate-700 px-3 py-1.5 text-sm text-slate-300 hover:border-slate-600" @click="openChooser('pin')">
          Pin…
        </button>
        <button class="rounded-lg border border-rose-500/40 px-3 py-1.5 text-sm text-rose-300 hover:bg-rose-500/10" @click="confirmForget = true">
          Forget…
        </button>
      </div>
    </div>

    <p v-if="loading" class="py-16 text-center text-slate-500">Loading…</p>
    <LoadFailed v-else-if="failed" what="this machine" :error="failed" @retry="load()" />
    <div v-else-if="!host" class="py-16 text-center text-slate-400">
      No machine with that address has been seen here. One is recorded the first time it asks to boot.
    </div>

    <template v-else>
      <!-- The override banner. A pin is invisible in a table of forty machines
           and is exactly the thing somebody forgets they set. -->
      <div
        v-if="overridden"
        class="flex flex-wrap items-center gap-3 rounded-lg border px-4 py-3 text-sm"
        :class="
          host.once_profile
            ? 'border-amber-400/40 bg-amber-400/10 text-amber-100'
            : 'border-violet-400/40 bg-violet-400/10 text-violet-100'
        "
      >
        <p class="min-w-0 wrap-anywhere">
          <template v-if="host.once_profile">
            <b>Next boot only:</b> <code class="font-mono">{{ host.once_profile }}</code>. Used up when the script is served,
            not when a file is offered.
          </template>
          <template v-else>
            <b>Pinned:</b> <code class="font-mono">{{ host.pinned_profile }}</code>, whatever the rules say.
          </template>
        </p>
        <button class="ml-auto text-xs underline" @click="clearOverride">
          {{ host.once_profile ? "Clear the one-shot" : "Remove the pin" }}
        </button>
      </div>

      <div class="grid gap-6 lg:grid-cols-3">
        <section class="min-w-0 space-y-4">
          <div>
            <h2 class="mb-2 text-xs font-semibold tracking-wider text-slate-500 uppercase">What this machine told us</h2>
            <dl class="divide-y divide-slate-800 rounded-xl border border-slate-800 bg-slate-900/40 text-sm">
              <div v-for="[key, label] in FACTS" :key="key" class="flex justify-between gap-4 px-4 py-2">
                <dt class="shrink-0 text-slate-500">{{ label }}</dt>
                <dd class="min-w-0 text-right font-mono text-xs wrap-anywhere text-slate-300">{{ host[key] || "—" }}</dd>
              </div>
              <div v-for="[key, label] in SEEN" :key="key" class="flex justify-between gap-4 px-4 py-2">
                <dt class="text-slate-500">{{ label }}</dt>
                <dd class="text-xs text-slate-300" :title="exact(host[key])">{{ ago(host[key]) }}</dd>
              </div>
            </dl>
          </div>

          <div>
            <h2 class="mb-2 text-xs font-semibold tracking-wider text-slate-500 uppercase">Tags</h2>
            <div class="rounded-xl border border-slate-800 bg-slate-900/40 px-4 py-3">
              <div class="flex flex-wrap gap-1.5">
                <span
                  v-for="t in host.tags"
                  :key="t"
                  class="inline-flex min-w-0 items-center gap-1 rounded-full border border-slate-700 px-2 py-0.5 text-xs text-slate-300"
                >
                  <span class="min-w-0 break-all">{{ t }}</span>
                  <button class="shrink-0 text-slate-400 hover:text-rose-400" :aria-label="`Remove the tag ${t}`" @click="removeTag(t)">✕</button>
                </span>
                <span v-if="!host.tags.length" class="text-xs text-slate-600">none</span>
              </div>
              <form class="mt-3 flex gap-2" @submit.prevent="addTag">
                <input
                  ref="tagBox"
                  v-model="newTag"
                  aria-label="Add tags, separated by commas"
                  placeholder="add a tag"
                  class="min-w-0 flex-1 rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 font-mono text-xs focus:border-slate-600"
                />
                <button class="rounded-lg border border-slate-700 px-3 text-xs text-slate-300 hover:border-slate-600">Add</button>
              </form>
            </div>
          </div>
        </section>

        <section class="min-w-0 space-y-4 lg:col-span-2">
          <!-- The question somebody opens this page to ask. -->
          <div>
            <h2 class="mb-2 text-xs font-semibold tracking-wider text-slate-500 uppercase">What it would boot right now</h2>
            <div class="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
              <p v-if="!decision" class="text-sm text-slate-500">
                Could not work it out.
                <button class="text-sky-300 underline" @click="predict">Try again</button>
              </p>
              <template v-else>
                <div class="flex flex-wrap items-baseline gap-3">
                  <code class="text-lg break-all text-sky-300">{{ decision.decision.profile || "nothing" }}</code>
                  <span class="rounded-full border border-slate-700 px-2 py-0.5 text-xs text-slate-400">from the {{ decision.decision.source }}</span>
                </div>
                <p class="mt-1 text-sm break-words text-slate-400">{{ decision.decision.reason }}</p>

                <details class="mt-3">
                  <summary class="cursor-pointer text-xs text-slate-500 hover:text-slate-300">every rule, and why it did or did not fire</summary>
                  <RuleTrace class="mt-2" :trace="decision.trace" />
                </details>

                <details v-if="decision.script" class="mt-2">
                  <summary class="cursor-pointer text-xs text-slate-500 hover:text-slate-300">the script it would be served</summary>
                  <pre
                    tabindex="0"
                    aria-label="The script it would be served"
                    class="mt-2 max-h-72 overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-slate-300"
                  >{{ decision.script }}</pre>
                </details>
              </template>
            </div>
          </div>

          <div>
            <h2 class="mb-2 text-xs font-semibold tracking-wider text-slate-500 uppercase">What has happened to it</h2>
            <EventTable label="What has happened to it" :rows="events" :machine="false">
              <template #empty>Nothing recorded yet.</template>
            </EventTable>
          </div>
        </section>
      </div>

      <Modal
        v-if="choosing"
        :title="choosing === 'pin' ? `Pin ${host.mac}` : `Boot ${host.mac} once`"
        @close="choosing = null"
      >
        <ProfileChoice v-model="chosen" :profiles="profiles" :mode="choosing" :machines="host.mac" />

        <template #actions="{ leave }">
          <button class="rounded-lg px-3 py-1.5 text-sm text-slate-300 hover:text-slate-100" @click="leave">Cancel</button>
          <button
            class="rounded-lg bg-sky-400 px-3 py-1.5 text-sm font-semibold text-slate-950 hover:bg-sky-300 disabled:opacity-50"
            :disabled="!chosen || working"
            @click="applyChoice"
          >
            {{ working ? "Working…" : choosing === "pin" ? "Pin it" : "Set it" }}
          </button>
        </template>
      </Modal>

      <ConfirmDialog
        v-if="confirmForget"
        :title="`Forget ${host.mac}?`"
        action="Forget it"
        danger
        :busy="working"
        @close="confirmForget = false"
        @confirm="forget"
      >
        <ForgetWarning />
      </ConfirmDialog>
    </template>
  </div>
</template>
