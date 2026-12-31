// First: they take over fetch and WebSocket before anything of the app's loads.
import { apiSettled, unhandledRequests, useApi } from "./kit/mockApi.js";
import { resetSockets } from "./kit/mockSocket.js";

import "../resources/css/app.css";
import { setup } from "@storybook/vue3-vite";
import { h } from "vue";
import { createMemoryHistory } from "vue-router";
import { ACCESSIBILITY, checkStory, watchForProblems } from "./kit/checks.js";
import { session } from "../resources/js/lib/api.js";
import { live, restartLive } from "../resources/js/lib/live.js";
import { makeRouter, routes } from "../resources/js/lib/router.js";
import { schema } from "../resources/js/lib/schema.js";
import { dismiss, toasts } from "../resources/js/lib/toast.js";
import * as fixtures from "../resources/js/test/fixtures/api.js";
import Toasts from "../resources/js/components/Toasts.vue";

// As in resources/views: the body carries the background and the text colour.
document.body.classList.add("bg-slate-950", "text-slate-200", "antialiased");

// A dialog that is still fading in is not visible yet, and a test does not wait.
if (globalThis.__vitest_browser__) {
  const still = document.createElement("style");
  still.textContent = ".rise { animation: none !important; }";
  document.head.append(still);
}

/** Where a link went, for a story to look at: `app.router.currentRoute`. */
setup(async (app, { parameters }) => {
  watchForProblems(app);
  // The real pages only for a story about the whole app. Anywhere else a link
  // is followed to an empty page, not to one that starts loading.
  const list = parameters.pages ? routes : routes.map((route) => (route.component ? { ...route, component: { render: () => null } } : route));
  const router = makeRouter(createMemoryHistory(), list);
  await router.replace(parameters.route ?? "/");
  app.use(router);
});

/** @type { import('@storybook/vue3-vite').Preview } */
export default {
  tags: ["autodocs"],
  parameters: {
    controls: { expanded: true, matchers: { date: /(_at|_seen)$/ } },
    backgrounds: { disable: true },
    a11y: ACCESSIBILITY,
    // Each in a frame of its own: a dialog takes over the page it opens on, and
    // the mocked server answers for one story at a time.
    docs: { story: { inline: false, height: "24rem" } },
    viewport: {
      options: {
        phone320: { name: "Phone, 320 wide", styles: { width: "320px", height: "640px" } },
        phone: { name: "Phone, 390 wide", styles: { width: "390px", height: "844px" } },
        tablet: { name: "Tablet", styles: { width: "768px", height: "1024px" } },
      },
    },
    options: { storySort: { order: ["Guide", "App", "Pages", "Policy", "Machines", "Parts"] } },
  },
  decorators: [
    // A component's notices belong to the shell. A story about the shell has them already.
    (story, { parameters }) => {
      const Story = story();
      return () => (parameters.pages ? h(Story) : [h(parameters.bare ? "div" : "main", { class: "p-4" }, [h(Story)]), h(Toasts)]);
    },
  ],
  beforeEach({ parameters }) {
    localStorage.clear();
    resetSockets();
    Object.assign(session, {
      token: "example-token",
      needsToken: false,
      tokenRefused: false,
      tokenNotConfigured: false,
      name: "kindling",
      server: "192.0.2.10",
      base: "http://192.0.2.10",
      version: "0.1.0",
      lastWrite: 0,
      policyRevision: 12,
      ...parameters.session,
    });
    for (const { id } of [...toasts]) dismiss(id);
    Object.assign(schema, fixtures.schema(), { loaded: true });
    useApi({ ...fixtures.server(), ...parameters.api });
    // Connected and greeted, so nothing on the page is reading "reconnecting".
    live.state = "live";
    restartLive();
  },
  async afterEach(context) {
    await apiSettled();
    await checkStory(context, unhandledRequests());
  },
};
