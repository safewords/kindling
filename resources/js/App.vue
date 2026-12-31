<script setup>
import { RouterLink, RouterView, useRoute } from "vue-router";
import { computed, ref } from "vue";
import Toasts from "./components/Toasts.vue";
import { ownWrite, session, setToken } from "./lib/api.js";
import { count } from "./lib/format.js";
import { live, restartLive, useLive } from "./lib/live.js";
import { focusHeading } from "./lib/router.js";
import { notify } from "./lib/toast.js";

const route = useRoute();
const tokenInput = ref("");

const NAV = [
  { to: "/", label: "Overview", exact: true },
  { to: "/devices", label: "Machines" },
  { to: "/policy", label: "Policy" },
  { to: "/events", label: "Boot log" },
  { to: "/config", label: "Configuration" },
];

const active = (item) =>
  item.exact ? route.path === item.to : route.path.startsWith(item.to);

function saveToken() {
  if (!tokenInput.value.trim()) return;
  setToken(tokenInput.value);
  tokenInput.value = "";
  // The feed was closed to this tab and the pages' requests were refused;
  // both are tried again with the token.
  restartLive();
  // The form goes away with the answer.
  focusHeading();
}

// A change to the policy or the configuration is announced here, once, on
// whatever screen is open — because the person who needs to hear that the
// running policy just changed is rarely the one looking at the policy editor.
// This tab's own writes are skipped: the screen that made them has said so.
useLive({
  policy: (change) => {
    if (!change.reloaded) {
      // Shown even for this tab's own write. A save that did not take is the
      // one message that must not be deduplicated away.
      notify.bad("The stored policy did not load. The previous policy is still running.", change.error);
    } else if (!ownWrite()) {
      notify.info(`Policy reloaded: ${count(change.rules, "rule")}, ${count(change.profiles, "profile")}.`);
    }
  },
  config: (change) => {
    if (ownWrite()) return;
    notify.info(
      "The configuration was edited. It takes effect when the server restarts.",
      (change.changed || []).join(", "),
    );
  },
});

/** A feed with no token to present is not going to come back by itself. */
const feed = computed(() => (session.needsToken ? "no token" : live.state));
const LIVE_TITLE = {
  live: "Changes appear as they happen.",
  "no token": "The live feed needs the API token too. What is on screen may be out of date.",
};
</script>

<template>
  <div class="min-h-full">
    <a href="#main" class="sr-only focus:not-sr-only focus:absolute focus:z-40 focus:bg-slate-950 focus:p-3" @click.prevent="focusHeading">
      Skip to the page
    </a>
    <header class="sticky top-0 z-30 border-b border-slate-800 bg-slate-950/90 backdrop-blur">
      <div class="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-8 gap-y-2 px-4">
        <RouterLink to="/" class="flex shrink-0 items-baseline gap-1.5 py-3 text-base font-semibold tracking-tight">
          kindling
        </RouterLink>

        <nav aria-label="Main" class="flex flex-1 flex-wrap gap-x-1">
          <RouterLink
            v-for="item in NAV"
            :key="item.to"
            :to="item.to"
            :aria-current="active(item) ? 'page' : undefined"
            class="border-b-2 px-3 py-3 text-sm transition-colors"
            :class="
              active(item)
                ? 'border-sky-400 text-slate-100'
                : 'border-transparent text-slate-400 hover:border-slate-700 hover:text-slate-200'
            "
          >
            {{ item.label }}
          </RouterLink>
        </nav>

        <!-- The address machines are told to come back to. It is on every
             screen because it is the one setting whose being wrong explains
             every other symptom. -->
        <div class="hidden items-center gap-2 py-3 text-xs text-slate-500 lg:flex">
          <span class="text-slate-600">machines reach</span>
          <code class="font-mono text-slate-400">{{ session.server || "—" }}</code>
        </div>

        <!-- Whether what is on screen is current. Said out loud because a
             screen that has silently stopped updating looks exactly like a
             network where nothing is booting. -->
        <div
          class="flex items-center gap-1.5 py-3 text-xs"
          role="status"
          :class="feed === 'live' ? 'text-emerald-400' : 'text-amber-300'"
          :title="LIVE_TITLE[feed] || 'Not connected to the live feed; what is on screen may be out of date. Retrying.'"
        >
          <span class="relative flex h-2 w-2">
            <span
              v-if="feed === 'live'"
              class="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-40"
            ></span>
            <span
              class="relative inline-flex h-2 w-2 rounded-full"
              :class="feed === 'live' ? 'bg-emerald-400' : 'bg-amber-300'"
            ></span>
          </span>
          {{ feed }}
        </div>
      </div>
    </header>

    <!-- Everything the interface shows or changes is guarded by a token, so
         if the server has refused one the whole interface says so once, here,
         rather than each screen failing on its own. -->
    <div
      v-if="session.needsToken"
      class="border-b border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100"
    >
      <div class="mx-auto flex max-w-[1600px] flex-wrap items-center gap-3">
        <template v-if="session.tokenNotConfigured">
          <div class="flex-1">
            <b>No API token is configured on this server</b>, so the management API —
            and with it this interface — is closed. Machines still boot. Set <code class="font-mono">token</code> under
            <code class="font-mono">[api]</code> in <code class="font-mono">kindling.toml</code> (or
            <code class="font-mono">PXE_API_TOKEN</code> in the environment) and restart.
          </div>
        </template>
        <template v-else>
          <form class="flex flex-1 flex-wrap items-center gap-3" @submit.prevent="saveToken">
            <label for="token" class="flex-1">
              <b v-if="session.tokenRefused">That token is not this server's token.</b>
              This interface needs the server's API token.
            </label>
            <input
              id="token"
              v-model="tokenInput"
              type="password"
              autocomplete="current-password"
              placeholder="PXE_API_TOKEN"
              class="w-72 max-w-full rounded-md border border-amber-500/30 bg-slate-950/60 px-3 py-1.5 font-mono text-xs text-amber-50 focus:border-amber-400"
            />
            <button class="rounded-md bg-amber-400 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-300">Use it</button>
          </form>
        </template>
      </div>
    </div>

    <main id="main" class="mx-auto max-w-[1600px] px-4 py-6">
      <RouterView />
    </main>

    <Toasts />
  </div>
</template>
