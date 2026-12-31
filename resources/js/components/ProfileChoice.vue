<script setup>
import { computed } from "vue";
import { RouterLink } from "vue-router";
import Field from "./Field.vue";

/**
 * Which profile to send a machine to, and what that will do to it.
 *
 * kindling cannot tell an installer from a rescue system: both are a kernel and
 * a command line. So it says what an installer would do, for every profile that
 * could be one, before the button is pressed.
 */
const chosen = defineModel({ type: String, required: true });

const props = defineProps({
  /** Null when the policy could not be read. */
  profiles: { type: Array, default: null },
  /** `once` for the next boot only, `pin` for every boot. */
  mode: { type: String, required: true },
  /** Who it is about, as it reads in a sentence: an address, or "3 machines". */
  machines: { type: String, required: true },
  many: { type: Boolean, default: false },
});

const profile = computed(() => props.profiles?.find((p) => p.name === chosen.value));
/** These two never run anything on the machine. */
const runsSomething = computed(() => profile.value && !["local", "ignore"].includes(profile.value.kind));
</script>

<template>
  <p v-if="!profiles" class="text-sm text-slate-300">
    The profiles could not be loaded, so there is nothing to choose from. Close this and open it again to retry.
  </p>
  <p v-else-if="!profiles.length" class="text-sm text-slate-300">
    There is no profile to choose yet. Make one on the
    <RouterLink :to="{ path: '/policy', query: { tab: 'profiles' } }" class="text-sky-300 underline">Policy screen</RouterLink>.
  </p>
  <div v-else class="space-y-3">
    <Field v-slot="field" label="Profile" :hint="profile?.body.description">
      <select
        v-bind="field"
        v-model="chosen"
        autofocus
        class="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm focus:border-slate-500"
      >
        <option v-for="p in profiles" :key="p.name" :value="p.name">{{ p.name }} — {{ p.label }}</option>
      </select>
    </Field>

    <p class="text-xs text-slate-400">
      <template v-if="mode === 'once'">
        The next boot only, whatever the rules or a pin say. It is used up when {{ many ? "each machine" : "the machine" }} is
        served its script, so one that never comes back keeps it.
      </template>
      <template v-else>Every boot, whatever the rules say, until somebody removes the pin.</template>
    </p>

    <div
      v-if="runsSomething"
      class="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-100"
    >
      <b>If {{ chosen }} installs an operating system, everything on the disks of {{ machines }} is erased</b>
      {{ mode === "once" ? "at the next boot." : "at the next boot, and again at every boot after it." }}
      kindling keeps no copy and cannot undo it.
    </div>
  </div>
</template>
