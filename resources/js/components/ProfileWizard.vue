<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import Field from "./Field.vue";
import Modal from "./Modal.vue";
import StaleNotice from "./StaleNotice.vue";
import { api } from "../lib/api.js";
import { clone, schema } from "../lib/schema.js";

/**
 * A profile — the thing a machine is sent to boot — as a form per kind, with
 * the iPXE it would produce rendered beside it as you type.
 *
 * The form is chosen by kind rather than showing every field at once: a menu
 * has no kernel and a kernel has no menu, and a form offering both is a form
 * that invites a profile that is neither.
 */
const props = defineProps({
  /** `{ name, body }` to edit, or null for a new profile. */
  profile: { type: Object, default: null },
  profiles: { type: Array, default: () => [] },
  saving: { type: Boolean, default: false },
  /** The policy changed elsewhere while this was open. */
  stale: { type: Boolean, default: false },
});
const emit = defineEmits(["close", "save", "reload"]);

const isNew = computed(() => !props.profile);
const name = ref("");
const body = ref({});
const kind = ref("kernel");
const step = ref("kind");

watch(
  () => props.profile,
  (profile) => {
    name.value = profile?.name || "";
    body.value = clone(profile?.body || {});
    body.value.initrd ||= [];
    body.value.entries ||= [];
    body.value.bootfile ||= {};
    kind.value = profile?.kind || "kernel";
    step.value = profile ? "details" : "kind";
  },
  { immediate: true },
);

const nameBox = ref(null);
async function chooseKind(value) {
  const untouched = !unsaved.value;
  kind.value = value;
  if (value === "script" && !body.value.script) body.value.script = "#!ipxe\necho Hello from {{mac}}\nshell\n";
  if (value === "menu" && !body.value.entries.length) {
    body.value.entries = props.profiles.slice(0, 2).map((p) => ({ profile: p.name }));
    body.value.timeout ??= 30;
  }
  step.value = "details";
  // Picking a kind and changing your mind is not work worth asking about.
  if (untouched) saved.value = draft.value;
  await nextTick();
  nameBox.value.focus();
}

/** Only the fields this kind uses, so a leftover kernel never rides along on a menu. */
const payload = computed(() => {
  const b = body.value;
  const out = { kind: kind.value };
  const listed = b.entries.filter((e) => e.profile);
  if (b.label?.trim()) out.label = b.label.trim();
  if (b.description?.trim()) out.description = b.description.trim();
  if (kind.value === "kernel") {
    if (b.kernel?.trim()) out.kernel = b.kernel.trim();
    const initrd = b.initrd.map((i) => i.trim()).filter(Boolean);
    if (initrd.length) out.initrd = initrd;
    if (b.cmdline?.trim()) out.cmdline = b.cmdline.trim();
  }
  if (kind.value === "script") out.script = b.script;
  if (kind.value === "menu") {
    out.entries = listed.map((e) => Object.fromEntries(Object.entries(e).filter(([, v]) => v !== "" && v != null)));
    if (b.timeout !== "" && b.timeout != null) out.timeout = Number(b.timeout);
    // Taking an entry off the menu takes it off being the default.
    if (listed.some((e) => e.profile === b.default)) out.default = b.default;
  }
  const bootfile = Object.fromEntries(Object.entries(b.bootfile).filter(([, file]) => file.trim()));
  if (Object.keys(bootfile).length) out.bootfile = bootfile;
  return out;
});

// --- what closing would lose ---
const draft = computed(() => JSON.stringify([name.value.trim(), payload.value]));
const saved = ref(draft.value);
const unsaved = computed(() => draft.value !== saved.value);

// --- the preview ---
const preview = ref({ script: "", problems: [], ok: true });
const previewMac = ref("");
let timer = null;
let asked = 0;
onBeforeUnmount(() => clearTimeout(timer));
watch(
  [payload, name, previewMac, step],
  () => {
    clearTimeout(timer);
    if (step.value === "kind") return;
    const mine = ++asked;
    timer = setTimeout(async () => {
      let answer;
      try {
        answer = await api.renderProfile({
          profile: payload.value,
          name: name.value.trim() || "preview",
          mac: previewMac.value.trim() || undefined,
        });
      } catch (e) {
        answer = { script: "", problems: [e.message], ok: false };
      }
      // A slow answer about an older draft says nothing about this one.
      if (mine === asked) preview.value = answer;
    }, 300);
  },
  { deep: true, immediate: true },
);

// --- boot file overrides ---
const bootfileRows = computed(() => Object.entries(body.value.bootfile));
const newBootArch = ref("");
function addBootfile() {
  const arch = newBootArch.value || "default";
  body.value.bootfile = { ...body.value.bootfile, [arch]: body.value.bootfile[arch] ?? "" };
  newBootArch.value = "";
}
function removeBootfile(arch) {
  const next = { ...body.value.bootfile };
  delete next[arch];
  body.value.bootfile = next;
}

const nameProblem = computed(() => {
  const typed = name.value.trim();
  if (!typed) return "";
  if (!/^[A-Za-z0-9._-]+$/.test(typed)) return "Letters, digits, - _ and . only: it goes into a URL.";
  // Saving would replace that one, whole, without a word.
  if (others.value.some((p) => p.name === typed)) return `There is already a profile called ${typed}. Pick another name.`;
  return "";
});
const renaming = computed(() => props.profile && name.value.trim() !== props.profile.name);
/** Why Save is off, when nothing else on the screen says so. */
const missing = computed(() => (name.value.trim() ? "" : "Give the profile a name to save it."));
const canSave = computed(() => !missing.value && !nameProblem.value && preview.value.ok && !props.saving);

function insert(field, placeholder) {
  body.value[field] = `${body.value[field] || ""}{{${placeholder}}}`;
}

function save() {
  const out = { ...payload.value };
  if (renaming.value) out.rename_to = name.value.trim();
  emit("save", { name: props.profile?.name || name.value.trim(), body: out });
}

const input =
  "mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-200 focus:border-sky-500/60";
const label = "text-xs uppercase tracking-wide text-slate-500";
const small = "rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs";
const kindSpec = computed(() => schema.profile_kinds.find((k) => k.kind === kind.value));
const others = computed(() => props.profiles.filter((p) => p.name !== props.profile?.name));
</script>

<template>
  <Modal
    wide
    :title="isNew ? 'New profile' : `Profile: ${profile.name}`"
    subtitle="What a machine is sent to boot. The iPXE it produces is rendered as you type."
    :unsaved="unsaved"
    @close="emit('close')"
  >
    <StaleNotice v-if="stale" class="mb-4" action="Load their change and keep mine" @load="emit('reload')">
      Somebody else changed the policy while this was open. Saving is refused until you load their change.
    </StaleNotice>

    <!-- Kind -->
    <section v-if="step === 'kind'" class="grid gap-2 sm:grid-cols-2">
      <button
        v-for="k in schema.profile_kinds"
        :key="k.kind"
        class="rounded-lg border px-4 py-3 text-left hover:border-sky-500/50 hover:bg-sky-500/5"
        :class="kind === k.kind ? 'border-sky-500/60' : 'border-slate-800'"
        @click="chooseKind(k.kind)"
      >
        <span class="block text-sm font-medium text-slate-100">{{ k.label }}</span>
        <span class="mt-0.5 block text-xs text-slate-500">{{ k.help }}</span>
      </button>
    </section>

    <section v-else class="grid gap-5 lg:grid-cols-2">
      <div class="min-w-0 space-y-4">
        <div class="flex items-center gap-2 text-xs">
          <span class="rounded-full border border-slate-700 px-2 py-0.5 text-slate-300">{{ kindSpec.label }}</span>
          <button class="text-sky-300 hover:text-sky-200" @click="step = 'kind'">change kind</button>
        </div>

        <div class="grid gap-3 sm:grid-cols-2">
          <Field
            v-slot="field"
            label="Name"
            :error="nameProblem"
            :hint="renaming ? 'Renaming updates every rule and menu that points at it.' : ''"
          >
            <input v-bind="field" ref="nameBox" v-model="name" placeholder="ubuntu-2404" :class="input" />
          </Field>
          <Field v-slot="field" label="Label">
            <input v-bind="field" v-model="body.label" placeholder="Ubuntu 24.04, unattended install" :class="[input, 'font-sans']" />
          </Field>
        </div>
        <Field v-slot="field" label="Description" hint="Shown to whoever picks this profile. Say so here if it wipes the disk.">
          <input v-bind="field" v-model="body.description" placeholder="Wipes the disk." :class="[input, 'font-sans']" />
        </Field>

        <!-- kernel -->
        <template v-if="kind === 'kernel'">
          <Field v-slot="field" label="Kernel">
            <input v-bind="field" v-model="body.kernel" placeholder="{{boot}}/images/ubuntu/vmlinuz" :class="input" />
          </Field>
          <div role="group" aria-label="Initrds">
            <div class="flex items-baseline justify-between">
              <span :class="label">Initrds</span>
              <button class="text-xs text-sky-300" @click="body.initrd.push('')">+ initrd</button>
            </div>
            <div v-for="(_, i) in body.initrd" :key="i" class="flex items-center gap-2">
              <input v-model="body.initrd[i]" :aria-label="`Initrd ${i + 1}`" :class="input" />
              <button class="text-xs text-slate-400 hover:text-rose-400" :aria-label="`Remove initrd ${i + 1}`" @click="body.initrd.splice(i, 1)">✕</button>
            </div>
          </div>
          <Field v-slot="field" label="Kernel command line">
            <textarea v-bind="field" v-model="body.cmdline" rows="3" :class="input"></textarea>
          </Field>
        </template>

        <!-- script -->
        <Field v-else-if="kind === 'script'" v-slot="field" label="iPXE script">
          <textarea v-bind="field" v-model="body.script" rows="12" spellcheck="false" :class="input"></textarea>
        </Field>

        <!-- menu -->
        <template v-else-if="kind === 'menu'">
          <div role="group" aria-label="Menu entries">
            <div class="flex items-baseline justify-between">
              <span :class="label">Entries</span>
              <button class="text-xs text-sky-300" @click="body.entries.push({ profile: '' })">+ entry</button>
            </div>
            <div v-for="(entry, i) in body.entries" :key="i" class="mt-1 flex flex-wrap items-center gap-2">
              <select v-model="entry.profile" :aria-label="`Entry ${i + 1}: profile`" class="min-w-32 flex-1" :class="small">
                <option value="">— profile —</option>
                <option v-for="p in others" :key="p.name" :value="p.name">{{ p.name }}</option>
              </select>
              <input v-model="entry.label" :aria-label="`Entry ${i + 1}: label`" placeholder="label" class="w-32" :class="small" />
              <input v-model="entry.key" :aria-label="`Entry ${i + 1}: shortcut key`" placeholder="key" maxlength="1" class="w-12 text-center font-mono" :class="small" />
              <button class="text-xs text-slate-400 hover:text-rose-400" :aria-label="`Remove entry ${i + 1}`" @click="body.entries.splice(i, 1)">✕</button>
            </div>
          </div>
          <div class="grid gap-3 sm:grid-cols-2">
            <Field v-slot="field" label="Default">
              <select v-bind="field" v-model="body.default" :class="input">
                <option :value="undefined">the first entry</option>
                <option v-for="e in body.entries.filter((e) => e.profile)" :key="e.profile" :value="e.profile">{{ e.profile }}</option>
              </select>
            </Field>
            <Field v-slot="field" label="Timeout (seconds)">
              <input v-bind="field" v-model.number="body.timeout" type="number" min="0" placeholder="wait forever" :class="input" />
            </Field>
          </div>
        </template>

        <p v-else class="text-sm text-slate-400">{{ kindSpec.help }} Nothing else to fill in.</p>

        <div v-if="kind === 'kernel' || kind === 'script'" class="text-xs text-slate-600">
          Placeholders, added to the end of the {{ kind === "kernel" ? "command line" : "script" }}:
          <button
            v-for="p in schema.placeholders"
            :key="p"
            class="mr-1 mb-1 rounded bg-slate-800 px-1 font-mono text-slate-400 hover:text-slate-100"
            @click="insert(kind === 'kernel' ? 'cmdline' : 'script', p === 'var.<name>' ? 'var.role' : p)"
          >
            {{ p }}
          </button>
          <span class="mt-1 block">iPXE's own <code v-pre>${…}</code> variables pass through untouched.</span>
        </div>

        <details class="rounded-lg border border-slate-800 px-3 py-2">
          <summary class="cursor-pointer text-xs text-slate-400">Hand this profile's machines a different stage-one loader</summary>
          <p class="mt-2 text-xs text-slate-600">
            For the rare machine that should get <code>pxelinux.0</code> or a vendor loader instead of iPXE, by architecture.
          </p>
          <div v-for="[arch] in bootfileRows" :key="arch" class="mt-1 flex flex-wrap items-center gap-2">
            <code class="w-28 text-xs text-slate-400">{{ arch }}</code>
            <input v-model="body.bootfile[arch]" :aria-label="`Loader for ${arch}`" placeholder="pxelinux.0" class="min-w-32 flex-1 font-mono" :class="small" />
            <button class="text-xs text-slate-400 hover:text-rose-400" :aria-label="`Remove the loader for ${arch}`" @click="removeBootfile(arch)">✕</button>
          </div>
          <div class="mt-2 flex gap-2">
            <select v-model="newBootArch" aria-label="Architecture" class="min-w-0" :class="small">
              <option value="">default</option>
              <option v-for="a in schema.architectures" :key="a" :value="a">{{ a }}</option>
            </select>
            <button class="text-xs text-sky-300" @click="addBootfile">+ loader</button>
          </div>
        </details>
      </div>

      <!-- preview -->
      <div class="min-w-0 space-y-2">
        <div class="flex flex-wrap items-center gap-2">
          <h3 class="text-xs font-semibold tracking-wider text-slate-400 uppercase">The iPXE it produces</h3>
          <input
            v-model="previewMac"
            aria-label="For which machine's address (optional)"
            placeholder="for a MAC… (optional)"
            class="w-44 font-mono sm:ml-auto"
            :class="small"
          />
        </div>
        <pre
          tabindex="0"
          aria-label="The iPXE it produces"
          class="max-h-[28rem] min-h-40 overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-slate-300"
        >{{ preview.script || "—" }}</pre>
        <div
          v-if="preview.problems.length"
          role="status"
          class="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs break-words text-rose-200"
        >
          <div v-for="p in preview.problems" :key="p">{{ p }}</div>
        </div>
      </div>
    </section>

    <template #actions="{ leave }">
      <p v-if="step !== 'kind' && missing" class="mr-auto self-center text-xs text-slate-400">{{ missing }}</p>
      <button class="rounded-lg px-3 py-1.5 text-sm text-slate-300 hover:text-slate-100" @click="leave">Cancel</button>
      <button
        v-if="step !== 'kind'"
        class="rounded-lg bg-sky-400 px-3 py-1.5 text-sm font-semibold text-slate-950 hover:bg-sky-300 disabled:opacity-40"
        :disabled="!canSave"
        @click="save"
      >
        {{ saving ? "Saving…" : "Save profile" }}
      </button>
    </template>
  </Modal>
</template>
