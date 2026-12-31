<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { RouterLink, useRoute } from "vue-router";
import DocEditor from "../components/DocEditor.vue";
import LeaveGuard from "../components/LeaveGuard.vue";
import LoadFailed from "../components/LoadFailed.vue";
import StaleNotice from "../components/StaleNotice.vue";
import { api, ownWrite } from "../lib/api.js";
import { count } from "../lib/format.js";
import { useLive } from "../lib/live.js";
import { notify } from "../lib/toast.js";

const config = ref(null);
const loading = ref(true);
const saving = ref(false);
const failed = ref(null);

const route = useRoute();
const TABS = [
  ["settings", "Settings"],
  ["source", "Source"],
];
/** In the address, so a reload and a shared link keep it. */
const tab = computed(() => (route.query.tab === "source" ? "source" : "settings"));

/** Values the operator has changed but not saved. */
const edits = ref({});
const source = ref("");
const checked = ref({ ok: false, problems: [], checking: false });
let checkTimer = null;

/** `kindling.toml` was written elsewhere while this screen held unsaved work. */
const stale = ref(false);

/** `quiet` keeps what is on screen while it loads — for a refresh nobody asked for. */
let loads = 0;
async function load({ quiet = false } = {}) {
  const mine = ++loads;
  if (!quiet) loading.value = true;
  try {
    const answer = await api.config();
    if (mine !== loads) return;
    // Somebody started typing while it was on its way.
    if (quiet && unsaved.value && !saving.value) return void (stale.value = true);
    config.value = answer;
    source.value = answer.text;
    edits.value = {};
    stale.value = false;
    failed.value = null;
  } catch (e) {
    if (mine !== loads) return;
    if (loading.value) failed.value = e;
  }
  loading.value = false;
}

onMounted(() => load());

const sections = computed(() =>
  config.value.sections.map((section) => ({
    name: section.name,
    settings: config.value.settings.filter((s) => s.section === section.name),
  })),
);

/**
 * What the control holds before anybody touches it. A secret's is empty,
 * whatever is set: the server sends stars, and an emptied box is not an
 * instruction to delete the token.
 */
const stored = (setting) => (setting.redacted ? "" : (setting.value ?? ""));
const shown = (setting) => edits.value[setting.key] ?? stored(setting);
const changed = (setting) => shown(setting) !== stored(setting);

const pending = computed(() => (config.value ? config.value.settings.filter(changed) : []));

function edit(setting, value) {
  edits.value = { ...edits.value, [setting.key]: value };
}

async function saveSettings() {
  saving.value = true;
  try {
    const changes = Object.fromEntries(
      pending.value.map((setting) => [setting.key, shown(setting) || null]),
    );
    const result = await api.patchConfig(changes);
    notify.ok(
      `${count(result.changed.length, "setting")} written.`,
      "Configuration is read at startup, so this takes effect when the server next starts.",
    );
    await load({ quiet: true });
  } catch (e) {
    notify.error(e);
  } finally {
    saving.value = false;
  }
}

const dirtySource = computed(() => Boolean(config.value) && source.value !== config.value.text);
const unsaved = computed(() => dirtySource.value || pending.value.length > 0);
/** Saving either tab rewrites the file that both of them show, so the other one's changes would go. */
const OTHER = "The other tab has unsaved changes too. Save or discard those first, or they are lost.";
const blocked = computed(() => (tab.value === "settings" ? dirtySource.value : pending.value.length > 0));

// The announcement carries only the names of what changed, so the values are
// fetched through the read API — which redacts the secret ones — exactly as
// on first load.
useLive({
  config: () => {
    if (saving.value || ownWrite()) return;
    if (unsaved.value) stale.value = true;
    else load({ quiet: true });
  },
  resync: () => !saving.value && !unsaved.value && load({ quiet: true }),
});

let asked = 0;
onBeforeUnmount(() => clearTimeout(checkTimer));
watch(source, () => {
  clearTimeout(checkTimer);
  const mine = ++asked;
  checked.value = { ok: false, problems: [], checking: dirtySource.value };
  if (!dirtySource.value) return;
  checkTimer = setTimeout(async () => {
    let answer;
    try {
      const outcome = await api.validateConfig(source.value);
      answer = { ok: outcome.ok, problems: outcome.problems || [] };
    } catch (e) {
      answer = { ok: false, problems: [e.message] };
    }
    // A slow answer about older text says nothing about this one.
    if (mine === asked) checked.value = { ...answer, checking: false };
  }, 350);
});

async function saveSource() {
  saving.value = true;
  try {
    await api.saveConfig(source.value);
    notify.ok("Written.", "Takes effect when the server next starts.");
    await load({ quiet: true });
  } catch (e) {
    notify.error(e);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="space-y-5">
    <h1 class="text-lg font-semibold text-slate-100">Configuration</h1>

    <p v-if="loading" class="py-16 text-center text-slate-500">Loading…</p>
    <LoadFailed v-else-if="failed" what="the configuration" :error="failed" @retry="load()" />

    <template v-else>
      <!-- Said once, at the top, rather than implied by a Save button that
           looks like it applied something. -->
      <div class="rounded-lg border border-slate-700/60 bg-slate-900/50 px-4 py-3 text-sm wrap-anywhere text-slate-400">
        Configuration is read <b class="text-slate-200">once, at startup</b>. Saving here writes
        <code class="font-mono">{{ config.path }}</code
        ><template v-if="!config.exists">, which does not exist yet</template>; the server picks it up when it next starts. Only
        service settings live here: the boot policy is in the database, on the Policy screen.
      </div>

      <!-- Somebody else changed the file while this screen had unsaved edits.
           Not reloaded underneath them — that would throw their work away — but
           not left unsaid either, because saving now would overwrite the other
           change without anyone having seen it. -->
      <StaleNotice v-if="stale" action="Discard mine and load theirs" @load="load()">
        The file was changed elsewhere while you were editing. Saving now would replace that change with yours.
      </StaleNotice>

      <div class="flex flex-wrap items-center gap-4">
        <nav aria-label="Configuration" class="flex gap-1">
          <RouterLink
            v-for="[key, label] in TABS"
            :key="key"
            :to="{ query: { tab: key } }"
            :aria-current="tab === key ? 'page' : undefined"
            class="rounded-lg px-3 py-1.5 text-sm"
            :class="tab === key ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-200'"
          >
            {{ label }}
          </RouterLink>
        </nav>

        <div v-if="tab === 'settings' && pending.length" class="ml-auto flex flex-wrap items-center gap-3">
          <span role="status" class="text-xs text-amber-300">{{ blocked ? OTHER : count(pending.length, "unsaved change") }}</span>
          <button class="rounded-lg border border-slate-700 px-3 py-1.5 text-sm text-slate-300" @click="edits = {}">Discard</button>
          <button
            class="rounded-lg bg-sky-400 px-3 py-1.5 text-sm font-semibold text-slate-950 hover:bg-sky-300 disabled:opacity-50"
            :disabled="saving || blocked"
            @click="saveSettings"
          >
            {{ saving ? "Saving…" : "Save" }}
          </button>
        </div>
      </div>

      <section v-if="tab === 'settings'" class="space-y-6">
        <div v-for="section in sections" :key="section.name">
          <h2 class="mb-2 text-xs font-semibold tracking-wider text-slate-500 uppercase">{{ section.name }}</h2>

          <div class="divide-y divide-slate-800 rounded-xl border border-slate-800">
            <div
              v-for="setting in section.settings"
              :key="setting.key"
              class="grid gap-3 px-4 py-3 sm:grid-cols-[18rem_1fr]"
              :class="changed(setting) ? 'bg-sky-500/5' : ''"
            >
              <div class="min-w-0">
                <label :for="setting.key" class="text-sm text-slate-200">{{ setting.label }}</label>
                <code class="mt-0.5 block font-mono text-xs break-all text-slate-600">{{ setting.path }}</code>
              </div>

              <div class="min-w-0">
                <select
                  v-if="setting.kind === 'boolean' || setting.kind === 'choice'"
                  :id="setting.key"
                  :aria-describedby="`${setting.key}-help`"
                  class="w-full max-w-xs rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm focus:border-slate-500"
                  :value="shown(setting)"
                  @change="edit(setting, $event.target.value)"
                >
                  <option value="">— default ({{ setting.default }}) —</option>
                  <option v-for="choice in setting.choices || ['true', 'false']" :key="choice" :value="choice">{{ choice }}</option>
                </select>

                <input
                  v-else
                  :id="setting.key"
                  :aria-describedby="`${setting.key}-help`"
                  :type="{ secret: 'password', integer: 'number' }[setting.kind] || 'text'"
                  :autocomplete="setting.kind === 'secret' ? 'new-password' : 'off'"
                  class="w-full max-w-md rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-sm focus:border-slate-500"
                  :value="shown(setting)"
                  :placeholder="setting.redacted ? setting.value : setting.default"
                  @input="edit(setting, $event.target.value)"
                />

                <div :id="`${setting.key}-help`" class="mt-1.5 text-xs leading-relaxed text-slate-500">
                  <p>{{ setting.help }}</p>
                  <p v-if="setting.redacted" class="mt-1">
                    One is set. Type a new value to replace it, or leave this empty to keep it. To remove it, use the Source tab.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="rounded-xl border border-slate-800 bg-slate-900/40 px-4 py-3">
          <h2 class="text-xs font-semibold tracking-wider text-slate-500 uppercase">What this process is actually running on</h2>
          <p class="mt-1 text-xs text-slate-600">
            Not the same as the file above once somebody has edited it without restarting, which is exactly when it is worth
            checking.
          </p>
          <dl class="mt-3 grid gap-x-8 gap-y-1.5 text-xs sm:grid-cols-2">
            <div v-for="(value, key) in config.running" :key="key" class="flex justify-between gap-4">
              <dt class="shrink-0 text-slate-500">{{ key.replace(/_/g, " ") }}</dt>
              <dd class="min-w-0 text-right font-mono wrap-anywhere text-slate-300">{{ String(value) }}</dd>
            </div>
          </dl>
        </div>
      </section>

      <section v-else class="space-y-3">
        <div class="flex flex-wrap items-center gap-3">
          <p class="min-w-48 flex-1 text-sm text-slate-500">
            The file itself, secrets included. It is checked as you type the same way the server checks it when it starts, so
            you cannot save a file that will not start.
          </p>
          <span v-if="dirtySource && blocked" role="status" class="text-xs text-amber-300">{{ OTHER }}</span>
          <button
            v-if="dirtySource"
            class="rounded-lg border border-slate-700 px-3 py-1.5 text-sm text-slate-300"
            @click="source = config.text"
          >
            Discard
          </button>
          <button
            class="rounded-lg bg-sky-400 px-3 py-1.5 text-sm font-semibold text-slate-950 hover:bg-sky-300 disabled:opacity-40"
            :disabled="!dirtySource || !checked.ok || saving || blocked"
            @click="saveSource"
          >
            {{ saving ? "Saving…" : "Save" }}
          </button>
        </div>

        <DocEditor
          v-model="source"
          label="The configuration file"
          :problems="checked.problems"
          :ok="checked.ok"
          :checking="checked.checking"
        />
      </section>
    </template>

    <LeaveGuard :unsaved="unsaved" page="Configuration" />
  </div>
</template>
