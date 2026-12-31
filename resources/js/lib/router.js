import { nextTick } from "vue";
import { START_LOCATION, createRouter } from "vue-router";
import { session } from "./api.js";

import Dashboard from "../pages/Dashboard.vue";
import Devices from "../pages/Devices.vue";
import Device from "../pages/Device.vue";
import Policy from "../pages/Policy.vue";
import Config from "../pages/Config.vue";
import Events from "../pages/Events.vue";

export const routes = [
  { path: "/", name: "dashboard", component: Dashboard, meta: { title: "Overview" } },
  { path: "/devices", name: "devices", component: Devices, meta: { title: "Machines" } },
  // Named by its address, so two machines open in two tabs can be told apart.
  { path: "/devices/:mac", name: "device", component: Device, props: true, meta: { title: (to) => `${to.params.mac} · Machines` } },
  { path: "/policy", name: "policy", component: Policy, meta: { title: "Policy" } },
  { path: "/config", name: "config", component: Config, meta: { title: "Configuration" } },
  { path: "/events", name: "events", component: Events, meta: { title: "Boot log" } },
  // Where the server-rendered pages used to live.
  { path: "/hosts", redirect: "/devices" },
  { path: "/rules", redirect: "/policy" },
];

const titleOf = (to) => (typeof to.meta.title === "function" ? to.meta.title(to) : to.meta.title);

/** Put the keyboard and a screen reader at the top of what is on screen now. */
export function focusHeading() {
  const heading = document.querySelector("main h1");
  heading?.setAttribute("tabindex", "-1");
  heading?.focus({ preventScroll: true });
}

export function makeRouter(history, list = routes) {
  const router = createRouter({
    history,
    routes: list,
    scrollBehavior: (to, from, saved) => saved ?? (to.path === from.path ? false : { top: 0 }),
  });

  router.afterEach(async (to, from, failure) => {
    if (failure) return;
    const title = titleOf(to);
    document.title = title ? `${title} · ${session.name}` : session.name;
    // Not on the first load, and not when only a filter or a tab changed.
    if (from === START_LOCATION || to.path === from.path) return;
    await nextTick();
    focusHeading();
  });

  return router;
}
