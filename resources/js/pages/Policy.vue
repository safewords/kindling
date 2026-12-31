<script setup>
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { RouterLink, useRoute } from "vue-router";
import ConfirmDialog from "../components/ConfirmDialog.vue";
import Field from "../components/Field.vue";
import LeaveGuard from "../components/LeaveGuard.vue";
import LoadFailed from "../components/LoadFailed.vue";
import Modal from "../components/Modal.vue";
import ProfileWizard from "../components/ProfileWizard.vue";
import RuleTrace from "../components/RuleTrace.vue";
import RuleWizard from "../components/RuleWizard.vue";
import StaleNotice from "../components/StaleNotice.vue";
import { api, ownWrite, session } from "../lib/api.js";
import { ago, count, exact } from "../lib/format.js";
import { useLive } from "../lib/live.js";
import { loadSchema, schema } from "../lib/schema.js";
import { notify } from "../lib/toast.js";

const TABS = [
  ["rules", "Rules"],
  ["profiles", "Profiles"],
  ["loaders", "Boot loaders"],
  ["settings", "Settings"],
  ["test", "Test a machine"],
  ["history", "History"],
];
const route = useRoute();
/** In the address, so a reload, Back and a shared link keep it. */
const tab = computed(() => (TABS.some(([key]) => key === route.query.tab) ? route.query.tab : "rules"));

const policy = ref(null);
const loading = ref(true);
const failed = ref(null);
const saving = ref(false);

/** The running policy changed while this screen held unsaved work. */
const stale = ref(false);

// --- editors ---
const editingRule = ref(undefined); // undefined = closed, null = new
const ruleSeed = ref(null);
const editingProfile = ref(undefined);
/** What is about to be deleted or restored: `{ kind, name, profile?, revision? }`. */
const confirming = ref(null);
const wizard = ref(null);
/** A profile being made from inside the rule wizard. */
const profileForWizard = ref(false);

let loads = 0;
async function load({ quiet = false, theirs = false } = {}) {
  const mine = ++loads;
  if (!quiet) loading.value = true;
  try {
    const [loaded] = await Promise.all([api.policy(), loadSchema()]);
    if (mine !== loads) return;
    // Somebody started an edit while it was on its way.
    if (quiet && !theirs && !saving.value && editing.value) return void (stale.value = true);
    policy.value = loaded;
    session.policyRevision = loaded.revision;
    stale.value = false;
    failed.value = null;
    if (tab.value === "history") loadHistory();
  } catch (e) {
    if (mine !== loads) return;
    if (loading.value) failed.value = e;
    if (theirs) notify.error(e);
  }
  loading.value = false;
}

/** Somebody else's change, asked for with a button. What is half done here is kept. */
const loadTheirs = () => load({ quiet: true, theirs: true });

onMounted(() => load());

/**
 * What is half done here. Loading somebody else's change underneath it would
 * also move the revision it is saved against, and their change would then be
 * overwritten without a word.
 */
const editing = computed(
  () =>
    editingRule.value !== undefined ||
    editingProfile.value !== undefined ||
    unsavedSettings.value ||
    unsavedLoaders.value,
);

useLive({
  policy: () => {
    if (saving.value || ownWrite()) return;
    if (editing.value) stale.value = true;
    else load({ quiet: true });
  },
  resync: () => !saving.value && !editing.value && load({ quiet: true }),
});

/** Make one change, then show the policy as it now is. One at a time: true when it worked. */
async function act(fn, message) {
  if (saving.value) return false;
  saving.value = true;
  try {
    const result = await fn();
    notify.ok(result.changed ? message : "Nothing changed.");
    await load({ quiet: true });
    return true;
  } catch (e) {
    notify.error(e);
    // Made against an older policy. The feed says so too, when it is there.
    if (e.status === 409) stale.value = true;
    return false;
  } finally {
    saving.value = false;
  }
}

// --- rules ---
function newRule() {
  ruleSeed.value = null;
  editingRule.value = null;
}
function duplicate(rule) {
  ruleSeed.value = rule;
  editingRule.value = null;
}
async function saveRule(payload) {
  const original = editingRule.value?.name;
  const ok = await act(
    () => (original ? api.putRule(original, payload) : api.addRule(payload)),
    original ? `Rule ${payload.name} saved.` : `Rule ${payload.name} added.`,
  );
  if (ok) editingRule.value = undefined;
}
const toggleRule = (rule) =>
  act(() => api.setRuleEnabled(rule.name, !rule.enabled), `${rule.name} is ${rule.enabled ? "off" : "on"}.`);

async function move(index, delta, event) {
  const button = event.currentTarget;
  const order = policy.value.rules.map((r) => r.name);
  const [name] = order.splice(index, 1);
  order.splice(index + delta, 0, name);
  if (!(await act(() => api.reorderRules(order), `${name} now runs ${index + delta + 1} of ${order.length}.`))) return;
  // The row moved in the page and let go of the keyboard. At the end of the
  // list this button is off, and the one beside it is not.
  await nextTick();
  if (button.disabled) (delta > 0 ? button.previousElementSibling : button.nextElementSibling).focus();
  else button.focus();
}

const filter = ref("");
const shownRules = computed(() => {
  const term = filter.value.trim().toLowerCase();
  return policy.value.rules
    .map((rule, index) => ({ rule, index }))
    .filter(({ rule }) =>
      [rule.name, rule.description, rule.profile, rule.described.when, rule.described.unless, ...rule.tag]
        .filter(Boolean)
        .some((text) => text.toLowerCase().includes(term)),
    );
});

// --- profiles ---
async function saveProfile({ name, body }) {
  const ok = await act(() => api.putProfile(name, body), `Profile ${body.rename_to || name} saved.`);
  if (!ok) return;
  editingProfile.value = undefined;
  if (profileForWizard.value) {
    profileForWizard.value = false;
    await nextTick();
    wizard.value.useProfile(body.rename_to || name);
  }
}
function closeProfile() {
  editingProfile.value = undefined;
  profileForWizard.value = false;
}
function profileFromWizard() {
  profileForWizard.value = true;
  editingProfile.value = null;
}

// --- settings and loaders ---
/** Only what was changed here, so somebody else's change to the rest is kept. */
const settingEdits = ref({});
const settings = computed(() => ({
  default_profile: policy.value.settings.default_profile || "",
  timezone_offset_minutes: policy.value.settings.timezone_offset_minutes,
  ...settingEdits.value,
}));
const unsavedSettings = computed(() =>
  Object.entries(settingEdits.value).some(([key, value]) => value !== (policy.value.settings[key] ?? "")),
);
async function saveSettings() {
  const { default_profile, timezone_offset_minutes } = settings.value;
  const saved = await act(
    () =>
      api.putSettings({
        default_profile: default_profile || null,
        timezone_offset_minutes: Number(timezone_offset_minutes),
      }),
    "Settings saved.",
  );
  if (saved) settingEdits.value = {};
}

const loaderDraft = ref({ arch: "", file: "" });
const loaderRows = computed(() => Object.entries(policy.value.bootloaders));
const loaderEdits = ref({});
const loaderChanged = ([arch, file]) => (loaderEdits.value[arch] ?? file) !== file;
const unsavedLoaders = computed(
  () => Boolean(loaderDraft.value.arch || loaderDraft.value.file) || (Boolean(policy.value) && loaderRows.value.some(loaderChanged)),
);
async function saveLoader(arch) {
  const file = loaderEdits.value[arch].trim();
  if (!file) return notify.bad("Name a file, or remove the loader.");
  if (await act(() => api.setBootloader(arch, file), `Loader for ${arch} saved.`)) delete loaderEdits.value[arch];
}
async function removeLoader(arch) {
  if (!(await act(() => api.setBootloader(arch, null), `Loader for ${arch} removed.`))) return;
  delete loaderEdits.value[arch];
  newArch.value.focus();
}
const newArch = ref(null);
async function addLoader() {
  const arch = loaderDraft.value.arch.trim();
  const file = loaderDraft.value.file.trim();
  if (!arch || !file) return notify.bad("Name an architecture and a file.");
  // Adding it again would replace the one that is there.
  if (arch in policy.value.bootloaders) return notify.bad(`There is already a loader for ${arch}. Change it in its own row.`);
  if (await act(() => api.setBootloader(arch, file), `Loader for ${arch} saved.`)) {
    loaderDraft.value = { arch: "", file: "" };
    newArch.value.focus();
  }
}

// --- deleting and restoring ---
const inUse = computed(() => {
  const profile = confirming.value.profile;
  if (!profile) return [];
  return [
    ...(profile.is_default ? ["the default profile (see Settings)"] : []),
    ...profile.used_by.map((name) => `the rule ${name}`),
    ...profile.in_menus.map((name) => `the menu ${name}`),
  ];
});
const QUESTIONS = {
  rule: ({ name }) => ({ title: `Delete the rule ${name}?`, action: "Delete rule" }),
  profile: ({ name }) => ({
    title: inUse.value.length ? `The profile ${name} is in use` : `Delete the profile ${name}?`,
    action: inUse.value.length ? "" : "Delete profile",
  }),
  restore: ({ revision }) => ({ title: `Restore revision ${revision.id}?`, action: "Restore" }),
};
const question = computed(() => QUESTIONS[confirming.value.kind](confirming.value));
async function confirmed() {
  const { kind, name, revision } = confirming.value;
  const done = await {
    rule: () => act(() => api.removeRule(name), `Rule ${name} deleted.`),
    profile: () => act(() => api.removeProfile(name), `Profile ${name} deleted.`),
    restore: () => act(() => api.restoreRevision(revision.id), `Revision ${revision.id} restored.`),
  }[kind]();
  if (done) confirming.value = null;
}

// --- history ---
const history = ref(null);
const historyFailed = ref(null);
const viewing = ref(null);
async function loadHistory() {
  try {
    history.value = await api.revisions();
    historyFailed.value = null;
  } catch (e) {
    historyFailed.value = e;
  }
}
watch(tab, (now) => now === "history" && loadHistory());
async function view(revision) {
  try {
    viewing.value = await api.revision(revision.id);
  } catch (e) {
    notify.error(e);
  }
}

// --- the tester ---
const SUBJECT = [
  ["mac", "Address", "02:00:00:11:22:33"],
  ["arch", "Architecture", "x64-uefi"],
  ["product", "Product", "OptiPlex 7090"],
  ["hostname", "Hostname", "lab-01"],
  ["client_ip", "IP address", "192.0.2.50"],
];
const subject = ref({ mac: "02:00:00:11:22:33", arch: "x64-uefi", stage: "ipxe", product: "", hostname: "", client_ip: "" });
const result = ref(null);
const testFailed = ref(null);
const testing = ref(false);
let tests = 0;
// An answer is about the machine that was described when it was asked for.
watch(
  [subject, policy],
  () => {
    tests += 1;
    testing.value = false;
    result.value = testFailed.value = null;
  },
  { deep: true },
);
async function runTest() {
  const mine = ++tests;
  testing.value = true;
  testFailed.value = null;
  let answer = null;
  let error = null;
  try {
    answer = await api.test(Object.fromEntries(Object.entries(subject.value).filter(([, v]) => v.trim())));
  } catch (e) {
    error = e;
  }
  if (mine !== tests) return;
  result.value = answer;
  testFailed.value = error;
  testing.value = false;
}

/** What else the tested machine would come away with. */
const consequences = computed(() => {
  const { tags, removed_tags, vars } = result.value.decision;
  return does({ tag: tags, remove_tags: removed_tags, set: vars });
});

const does = (rule) => {
  const parts = [];
  if (rule.profile) parts.push(["boots", rule.profile, "text-sky-300"]);
  if (rule.tag.length) parts.push(["tags", `+${rule.tag.join(" +")}`, "text-emerald-300"]);
  if (rule.remove_tags.length) parts.push(["untags", `−${rule.remove_tags.join(" −")}`, "text-rose-300"]);
  for (const [k, v] of Object.entries(rule.set)) parts.push(["sets", `${k}=${v}`, "text-violet-300"]);
  return parts;
};
</script>


<template>
  <div class="space-y-5">
    <h1 class="text-lg font-semibold text-slate-100">Policy</h1>

    <p v-if="loading" class="py-16 text-center text-slate-500">Loading…</p>
    <LoadFailed v-else-if="failed" what="the policy" :error="failed" @retry="load()" />

    <template v-else>
      <div v-if="policy.last_error" class="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm">
        <div class="font-semibold text-rose-200">The stored policy does not load, so what is running is older than it.</div>
        <pre class="mt-2 font-mono text-xs break-words whitespace-pre-wrap text-rose-200">{{ policy.last_error.error }}</pre>
      </div>

      <StaleNotice v-if="stale" action="Load their change" @load="loadTheirs">
        Somebody else changed the policy. Saving is refused until you load their change. What you have typed here is kept.
      </StaleNotice>

      <div class="flex flex-wrap items-center gap-4">
        <nav aria-label="Policy" class="flex flex-wrap gap-1">
          <RouterLink
            v-for="[key, label] in TABS"
            :key="key"
            :to="{ query: { tab: key } }"
            :aria-current="tab === key ? 'page' : undefined"
            class="rounded-lg px-3 py-1.5 text-sm transition-colors"
            :class="tab === key ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-200'"
          >
            {{ label }}
          </RouterLink>
        </nav>
        <div class="ml-auto flex min-w-0 flex-wrap items-center gap-3 text-xs text-slate-500">
          <span v-if="policy.revision">revision {{ policy.revision }}</span>
          <span v-if="policy.last_change" class="wrap-anywhere" :title="exact(policy.last_change.created_at)">
            {{ policy.last_change.summary }} · {{ ago(policy.last_change.created_at) }}
          </span>
        </div>
      </div>

      <!-- Rules -->
      <section v-if="tab === 'rules'" class="space-y-3">
        <div class="flex flex-wrap items-center gap-3">
          <p class="min-w-0 text-sm text-slate-500">
            In evaluation order. The first rule to choose a profile wins; rules that only tag or set variables carry on.
          </p>
          <input
            v-model="filter"
            type="search"
            aria-label="Filter the rules"
            placeholder="filter…"
            class="ml-auto w-48 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm focus:border-slate-500"
          />
          <button class="rounded-lg bg-sky-400 px-3 py-1.5 text-sm font-semibold text-slate-950 hover:bg-sky-300" @click="newRule">New rule</button>
        </div>
        <p v-if="filter && shownRules.length" class="text-xs text-slate-500">Clear the filter to change the order.</p>

        <ol class="space-y-2">
          <li
            v-for="{ rule, index } in shownRules"
            :key="rule.name"
            class="rounded-xl border border-slate-800 px-4 py-3"
            :class="rule.enabled ? 'bg-slate-900/40' : 'border-dashed'"
          >
            <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span class="w-10 shrink-0 text-right font-mono text-xs text-slate-600" title="Priority">{{ rule.priority }}</span>
              <button class="min-w-0 text-left font-mono text-sm break-all text-slate-100 hover:text-sky-300" @click="editingRule = rule">{{ rule.name }}</button>
              <span v-for="[verb, what, colour] in does(rule)" :key="verb + what" class="text-xs text-slate-500">
                {{ verb }} <code class="break-all" :class="colour">{{ what }}</code>
              </span>
              <span v-if="!rule.stops" class="text-xs text-slate-600">· carries on</span>

              <div class="ml-auto flex items-center gap-2 text-xs">
                <button
                  class="text-slate-400 hover:text-slate-200 disabled:opacity-30"
                  :disabled="Boolean(filter) || index === 0"
                  title="Run earlier"
                  :aria-label="`Run ${rule.name} earlier`"
                  @click="move(index, -1, $event)"
                >
                  ▲
                </button>
                <button
                  class="text-slate-400 hover:text-slate-200 disabled:opacity-30"
                  :disabled="Boolean(filter) || index === policy.rules.length - 1"
                  title="Run later"
                  :aria-label="`Run ${rule.name} later`"
                  @click="move(index, 1, $event)"
                >
                  ▼
                </button>
                <button
                  role="switch"
                  :aria-checked="rule.enabled"
                  :aria-label="rule.name"
                  class="rounded border px-2 py-0.5"
                  :class="rule.enabled ? 'border-emerald-400/40 text-emerald-300 hover:bg-emerald-400/10' : 'border-slate-600 text-slate-400'"
                  @click="toggleRule(rule)"
                >
                  {{ rule.enabled ? "on" : "off" }}
                </button>
                <button class="text-slate-400 hover:text-slate-200" :aria-label="`Edit ${rule.name}`" @click="editingRule = rule">edit</button>
                <button class="text-slate-400 hover:text-slate-200" :aria-label="`Duplicate ${rule.name}`" @click="duplicate(rule)">duplicate</button>
                <button class="text-slate-400 hover:text-rose-400" :aria-label="`Delete ${rule.name}`" @click="confirming = { kind: 'rule', name: rule.name }">delete</button>
              </div>
            </div>
            <p v-if="rule.description" class="mt-1 text-xs break-words text-slate-500 sm:pl-13">{{ rule.description }}</p>
            <p class="mt-1 text-xs wrap-anywhere text-slate-400 sm:pl-13">
              <span class="text-slate-600">when</span> {{ rule.described.when }}
              <template v-if="rule.described.unless"><span class="text-amber-400"> · unless</span> {{ rule.described.unless }}</template>
            </p>
          </li>
        </ol>

        <p v-if="!policy.rules.length" class="rounded-xl border border-slate-800 px-4 py-8 text-center text-sm text-slate-500">
          No rules yet, so every machine gets the default profile. Start with <b>New rule</b>.
        </p>
        <p v-else-if="!shownRules.length" role="status" class="rounded-xl border border-slate-800 px-4 py-8 text-center text-sm text-slate-500">
          No rule matches “{{ filter }}”.
        </p>
      </section>

      <!-- Profiles -->
      <section v-else-if="tab === 'profiles'" class="space-y-3">
        <div class="flex flex-wrap items-center gap-3">
          <p class="text-sm text-slate-500">
            What a machine can be sent to boot. When no rule chooses, it gets
            <code class="font-mono text-sky-300">{{ policy.settings.default_profile || "nothing" }}</code>.
          </p>
          <button
            class="ml-auto rounded-lg bg-sky-400 px-3 py-1.5 text-sm font-semibold text-slate-950 hover:bg-sky-300"
            @click="editingProfile = null"
          >
            New profile
          </button>
        </div>

        <ul class="grid gap-2 md:grid-cols-2">
          <li v-for="p in policy.profiles" :key="p.name" class="min-w-0 rounded-xl border border-slate-800 bg-slate-900/40 px-4 py-3">
            <div class="flex flex-wrap items-baseline gap-2">
              <button class="min-w-0 text-left font-mono text-sm break-all text-slate-100 hover:text-sky-300" @click="editingProfile = p">{{ p.name }}</button>
              <span class="rounded-full border border-slate-700 px-1.5 py-0.5 text-xs text-slate-400">{{ p.kind }}</span>
              <span v-if="p.is_default" class="rounded-full border border-sky-500/40 px-1.5 py-0.5 text-xs text-sky-300">default</span>
              <div class="ml-auto flex gap-2 text-xs">
                <button class="text-slate-400 hover:text-slate-200" :aria-label="`Edit ${p.name}`" @click="editingProfile = p">edit</button>
                <button class="text-slate-400 hover:text-rose-400" :aria-label="`Delete ${p.name}`" @click="confirming = { kind: 'profile', name: p.name, profile: p }">delete</button>
              </div>
            </div>
            <p class="mt-0.5 text-sm break-words text-slate-400">{{ p.label }}</p>
            <p v-if="p.body.description" class="mt-1 text-xs break-words text-slate-600">{{ p.body.description }}</p>
            <code v-if="p.body.kernel" class="mt-1.5 block font-mono text-xs break-all text-slate-600">{{ p.body.kernel }}</code>
            <p v-if="p.used_by.length || p.in_menus.length" class="mt-1.5 text-xs text-slate-600">
              used by
              <span v-for="r in p.used_by" :key="r" class="mr-1 font-mono break-all text-slate-500">{{ r }}</span>
              <span v-for="m in p.in_menus" :key="`m-${m}`" class="mr-1 font-mono break-all text-slate-500">menu:{{ m }}</span>
            </p>
          </li>
        </ul>
        <p v-if="!policy.profiles.length" class="rounded-xl border border-slate-800 px-4 py-8 text-center text-sm text-slate-500">
          No profiles yet, so there is nothing to boot. Start with <b>New profile</b>.
        </p>
      </section>

      <!-- Boot loaders -->
      <section v-else-if="tab === 'loaders'" class="space-y-3">
        <p class="text-sm text-slate-500">
          The binary the firmware is handed, by architecture. The wrong one loads, fails and falls through to the disk without a
          word, which is why <code class="font-mono">pxe:doctor</code> checks these exist.
        </p>
        <form
          aria-label="Boot loaders"
          class="relative overflow-x-auto rounded-xl border border-slate-800"
          @submit.prevent="addLoader"
        >
          <table class="w-full text-sm">
            <thead class="bg-slate-900/60 text-left text-xs tracking-wider text-slate-500 uppercase">
              <tr>
                <th class="px-4 py-2 font-semibold">Architecture</th>
                <th class="px-4 py-2 font-semibold">File, inside the boot root (or a URL)</th>
                <th class="w-40 px-4 py-2"><span class="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="[arch, file] in loaderRows" :key="arch" class="border-t border-slate-800/70">
                <td class="px-4 py-2 font-mono text-xs text-slate-300">{{ arch }}</td>
                <td class="px-4 py-1.5">
                  <input
                    :value="loaderEdits[arch] ?? file"
                    :aria-label="`Loader for ${arch}`"
                    class="w-full min-w-40 rounded border border-slate-800 bg-slate-950 px-2 py-1 font-mono text-xs focus:border-slate-600"
                    @input="loaderEdits[arch] = $event.target.value"
                    @keydown.enter.prevent="loaderChanged([arch, file]) && saveLoader(arch)"
                  />
                </td>
                <td class="px-4 py-1.5 text-right text-xs whitespace-nowrap">
                  <button v-if="loaderChanged([arch, file])" type="button" class="mr-3 text-sky-300" :aria-label="`Save the loader for ${arch}`" @click="saveLoader(arch)">
                    save
                  </button>
                  <button type="button" class="text-slate-400 hover:text-rose-400" :aria-label="`Remove the loader for ${arch}`" @click="removeLoader(arch)">remove</button>
                </td>
              </tr>
              <tr class="border-t border-slate-800/70 bg-slate-900/30">
                <td class="px-4 py-1.5">
                  <input
                    ref="newArch"
                    v-model="loaderDraft.arch"
                    list="architectures"
                    aria-label="Architecture to add"
                    placeholder="arm64-uefi"
                    class="w-full min-w-28 rounded border border-slate-800 bg-slate-950 px-2 py-1 font-mono text-xs"
                  />
                  <datalist id="architectures">
                    <option value="default" />
                    <option v-for="a in schema.architectures" :key="a" :value="a" />
                  </datalist>
                </td>
                <td class="px-4 py-1.5">
                  <input
                    v-model="loaderDraft.file"
                    aria-label="Its file"
                    placeholder="ipxe-arm64.efi"
                    class="w-full min-w-40 rounded border border-slate-800 bg-slate-950 px-2 py-1 font-mono text-xs"
                  />
                </td>
                <td class="px-4 py-1.5 text-right"><button class="text-xs text-sky-300">+ add</button></td>
              </tr>
            </tbody>
          </table>
        </form>
        <p class="text-xs text-slate-600">
          With none declared the built-in names are used: <code>undionly.kpxe</code> for BIOS, <code>ipxe.efi</code> for x64 UEFI.
        </p>
      </section>

      <!-- Settings -->
      <section v-else-if="tab === 'settings'" class="max-w-xl space-y-4">
        <Field v-slot="field" label="Default profile" hint="What a machine boots when no rule chose anything.">
          <select
            v-bind="field"
            :value="settings.default_profile"
            class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
            @change="settingEdits.default_profile = $event.target.value"
          >
            <option value="">— none: a machine no rule chose is not answered —</option>
            <option v-for="p in policy.profiles" :key="p.name" :value="p.name">{{ p.name }} — {{ p.label }}</option>
          </select>
        </Field>
        <Field label="Timezone offset, minutes from UTC">
          <template #default="field">
            <input
              v-bind="field"
              type="number"
              :value="settings.timezone_offset_minutes"
              class="mt-1 w-40 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm"
              @input="settingEdits.timezone_offset_minutes = Number($event.target.value)"
            />
          </template>
          <template #hint>
            Time-of-day and weekday conditions are evaluated in UTC shifted by this. For example, <code>-420</code> for US
            Pacific daylight time. Stated here rather than taken from the server, whose timezone is whatever its container
            inherited.
          </template>
        </Field>
        <button
          class="rounded-lg bg-sky-400 px-3 py-1.5 text-sm font-semibold text-slate-950 hover:bg-sky-300 disabled:opacity-40"
          :disabled="saving || !unsavedSettings"
          @click="saveSettings"
        >
          {{ saving ? "Saving…" : "Save settings" }}
        </button>
      </section>

      <!-- The tester -->
      <section v-else-if="tab === 'test'" class="space-y-4">
        <p class="text-sm text-slate-500">
          Describe a machine and see what the policy would send it, and why. Nothing is written. A machine the inventory already
          knows is tested with its tags and boot count.
        </p>
        <form class="space-y-4" @submit.prevent="runTest">
          <div class="grid gap-3 sm:grid-cols-3">
            <Field v-for="[key, text, example] in SUBJECT" :key="key" v-slot="field" :label="text">
              <input
                v-bind="field"
                v-model="subject[key]"
                :placeholder="example"
                class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm focus:border-slate-500"
              />
            </Field>
            <Field v-slot="field" label="Stage">
              <select v-bind="field" v-model="subject.stage" class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm">
                <option value="firmware">firmware (DHCP)</option>
                <option value="ipxe">iPXE (the script)</option>
              </select>
            </Field>
          </div>
          <button class="rounded-lg bg-sky-400 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-300 disabled:opacity-50" :disabled="testing">
            {{ testing ? "Asking…" : "What would it boot?" }}
          </button>
        </form>

        <LoadFailed v-if="testFailed" what="an answer" :error="testFailed" @retry="runTest" />
        <div v-else-if="result" class="space-y-3 rounded-xl border border-slate-800 bg-slate-900/40 p-4">
          <div role="status" class="flex flex-wrap items-baseline gap-3">
            <code class="text-lg break-all text-sky-300">{{ result.decision.profile || "nothing" }}</code>
            <span class="rounded-full border border-slate-700 px-2 py-0.5 text-xs text-slate-400">from the {{ result.decision.source }}</span>
            <span v-if="result.firmware" class="font-mono text-xs break-all text-slate-500">firmware would be handed {{ result.firmware.file }}</span>
          </div>
          <p class="text-sm break-words text-slate-400">{{ result.decision.reason }}</p>
          <ul v-if="consequences.length" class="text-xs text-slate-500">
            <li v-for="[verb, what, colour] in consequences" :key="verb + what">{{ verb }} <code class="break-all" :class="colour">{{ what }}</code></li>
          </ul>
          <RuleTrace :trace="result.trace" />
          <details v-if="result.script">
            <summary class="cursor-pointer text-xs text-slate-500 hover:text-slate-300">the script</summary>
            <pre
              tabindex="0"
              aria-label="The script"
              class="mt-2 max-h-80 overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-slate-300"
            >{{ result.script }}</pre>
          </details>
        </div>
      </section>

      <!-- History -->
      <section v-else class="space-y-3">
        <p class="text-sm text-slate-500">
          Every change to the policy, newest first, each kept whole. Restoring one is itself a change, so it can be undone too.
        </p>
        <LoadFailed v-if="historyFailed" what="the history" :error="historyFailed" @retry="loadHistory" />
        <p v-else-if="!history" class="text-sm text-slate-500">Loading…</p>
        <p v-else-if="!history.data.length" class="rounded-xl border border-slate-800 px-4 py-8 text-center text-sm text-slate-500">
          No changes yet.
        </p>
        <div v-else role="region" tabindex="0" aria-label="History" class="relative overflow-x-auto rounded-xl border border-slate-800">
          <table class="w-full text-sm">
            <thead class="bg-slate-900/60 text-left text-xs tracking-wider text-slate-500 uppercase">
              <tr>
                <th class="px-4 py-2 font-semibold">Revision</th>
                <th class="px-2 py-2 font-semibold">Change</th>
                <th class="px-2 py-2 font-semibold">By</th>
                <th class="px-2 py-2 font-semibold">When</th>
                <th class="px-2 py-2 font-semibold">Holds</th>
                <th class="px-4 py-2"><span class="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in history.data" :key="r.id" class="border-t border-slate-800/70">
                <td class="px-4 py-2 font-mono text-xs whitespace-nowrap text-slate-500">
                  {{ r.id }}<span v-if="r.id === history.current" class="font-sans text-sky-300"> running now</span>
                </td>
                <td class="min-w-48 px-2 py-2 wrap-anywhere text-slate-300">{{ r.summary }}</td>
                <td class="px-2 py-2 text-xs text-slate-500">{{ r.actor }}</td>
                <td class="px-2 py-2 text-xs whitespace-nowrap text-slate-500"><time :datetime="r.created_at" :title="exact(r.created_at)">{{ ago(r.created_at) }}</time></td>
                <td class="px-2 py-2 text-xs whitespace-nowrap text-slate-600">{{ count(r.rules, "rule") }} · {{ count(r.profiles, "profile") }}</td>
                <td class="px-4 py-2 text-right text-xs whitespace-nowrap">
                  <button class="text-slate-400 hover:text-slate-200" :aria-label="`View revision ${r.id}`" @click="view(r)">view</button>
                  <button
                    v-if="r.id !== history.current"
                    class="ml-3 text-amber-300 hover:text-amber-200"
                    :aria-label="`Restore revision ${r.id}`"
                    @click="confirming = { kind: 'restore', revision: r }"
                  >
                    restore
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <!-- Dialogs -->
      <RuleWizard
        v-if="editingRule !== undefined"
        ref="wizard"
        :rule="editingRule"
        :seed="ruleSeed"
        :policy="policy"
        :saving="saving"
        :stale="stale"
        @close="editingRule = undefined"
        @save="saveRule"
        @new-profile="profileFromWizard"
        @reload="loadTheirs"
      />

      <ProfileWizard
        v-if="editingProfile !== undefined"
        :profile="editingProfile"
        :profiles="policy.profiles"
        :saving="saving"
        :stale="stale"
        @close="closeProfile"
        @save="saveProfile"
        @reload="loadTheirs"
      />

      <Modal v-if="viewing" wide :title="`Revision ${viewing.id}`" :subtitle="viewing.summary" @close="viewing = null">
        <pre
          tabindex="0"
          aria-label="The whole policy at this revision"
          class="max-h-[32rem] overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-slate-300"
        >{{ JSON.stringify(viewing.document, null, 2) }}</pre>
      </Modal>

      <ConfirmDialog
        v-if="confirming"
        :title="question.title"
        :action="question.action"
        :danger="confirming.kind !== 'restore'"
        :busy="saving"
        @close="confirming = null"
        @confirm="confirmed"
      >
        <template v-if="confirming.kind === 'restore'">
          <p>
            The whole policy goes back to how it was after “{{ confirming.revision.summary }}”. The version running now stays in
            the history.
          </p>
          <p class="text-amber-200">
            Machines follow the restored rules from their next boot. If one of those rules installs an operating system, the
            machines it matches are installed again and everything on their disks is erased.
          </p>
        </template>
        <template v-else-if="inUse.length">
          <p>It cannot be deleted while these point at it. Change them first:</p>
          <ul class="list-inside list-disc">
            <li v-for="user in inUse" :key="user" class="wrap-anywhere">{{ user }}</li>
          </ul>
        </template>
        <p v-else>The version before this change stays in the history, so it can be restored.</p>
      </ConfirmDialog>
    </template>

    <LeaveGuard :unsaved="unsavedSettings || unsavedLoaders" page="Policy" />
  </div>
</template>
