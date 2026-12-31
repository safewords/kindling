import { createApp } from "vue";
import { createWebHistory } from "vue-router";

import App from "./App.vue";
import { session } from "./lib/api.js";
import { startLive } from "./lib/live.js";
import { makeRouter } from "./lib/router.js";

const mount = document.getElementById("app");

// Handed over in the document, so the first screen renders without waiting on
// a round trip to find out what this server calls itself.
session.name = mount.dataset.name || session.name;
session.server = mount.dataset.server || "";
session.base = mount.dataset.base || "";
session.version = mount.dataset.version || "";

// History mode: the server declares each of the routes, so a reload on
// /policy serves the shell rather than a 404.
createApp(App).use(makeRouter(createWebHistory())).mount(mount);

// After mounting, so the first screen's own load is not racing the socket for
// the connection — and a server that refuses the upgrade still renders.
startLive();
