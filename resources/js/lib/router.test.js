import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createApp, h, nextTick } from "vue";
import { RouterView, createMemoryHistory } from "vue-router";
import { session } from "./api.js";
import { useLeaveGuard } from "./leave.js";
import { useQuery } from "./query.js";
import { focusHeading, makeRouter, routes } from "./router.js";

let app;
let router;
let filters;
let unsaved = false;
const ask = vi.fn();

const Page = { render: () => h("h1", "A page") };
const Filtered = {
  setup() {
    filters = useQuery({ search: "", kind: "all" });
    useLeaveGuard(() => unsaved, ask);
    return () => h("h1", "Filtered");
  },
};
const list = routes.map((route) => (route.component ? { ...route, component: route.name === "events" ? Filtered : Page } : route));

async function open(path) {
  router = makeRouter(createMemoryHistory(), [...list, { path: "/plain", component: Page }]);
  await router.replace(path);
  app = createApp({ render: () => h("main", h(RouterView)) }).use(router);
  app.mount(document.body.appendChild(document.createElement("div")));
}

beforeEach(() => {
  vi.stubGlobal("scrollTo", () => {});
  session.name = "kindling";
  unsaved = false;
  ask.mockReset();
});
afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

test("each page names itself in the tab, and an old address still leads somewhere", async () => {
  await open("/");
  await nextTick();
  expect(document.title).toBe("Overview · kindling");
  expect(document.activeElement).toBe(document.body);
  await router.push("/hosts");
  expect(router.currentRoute.value.path).toBe("/devices");
  await router.push("/rules");
  expect(document.title).toBe("Policy · kindling");
  await router.push("/devices/02:00:00:11:22:01");
  expect(document.title).toBe("02:00:00:11:22:01 · Machines · kindling");
  await router.push("/plain");
  expect(document.title).toBe("kindling");
});

test("the keyboard follows to a new page, not to a new filter", async () => {
  await open("/");
  await router.push("/events");
  await nextTick();
  expect(document.activeElement.textContent).toBe("Filtered");
  document.activeElement.blur();
  await router.push("/events?kind=offer");
  await nextTick();
  expect(document.activeElement).toBe(document.body);
});

test("a page with no heading is left alone", () => {
  expect(() => focusHeading()).not.toThrow();
});

test("the page starts at the top, except on the way back and for a filter", () => {
  const { scrollBehavior } = makeRouter(createMemoryHistory(), list).options;
  expect(scrollBehavior({ path: "/a" }, { path: "/b" }, null)).toEqual({ top: 0 });
  expect(scrollBehavior({ path: "/a" }, { path: "/a" }, null)).toBe(false);
  expect(scrollBehavior({ path: "/a" }, { path: "/b" }, { top: 90 })).toEqual({ top: 90 });
});

test("a filter is kept in the address, and taken from it", async () => {
  await open("/events?kind=offer&kind=http");
  expect(filters).toEqual({ search: "", kind: "offer" });
  filters.search = "lab";
  await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe("/events?search=lab&kind=offer"));
  Object.assign(filters, { search: "", kind: "all" });
  await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe("/events"));
  await router.push("/events?search=back");
  expect(filters.search).toBe("back");
  // The next page's address is not this page's filter.
  const kept = filters;
  await router.push("/devices?search=other");
  expect(kept.search).toBe("back");
});

test("unsaved work stands in the way of another page, and of closing the tab", async () => {
  await open("/events");
  const closing = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(closing()).toBe(false);
  unsaved = true;
  expect(closing()).toBe(true);
  ask.mockReturnValueOnce(Promise.resolve(false));
  await router.push("/");
  expect(router.currentRoute.value.path).toBe("/events");
  // The page did not change, so neither did its name.
  expect(document.title).toBe("Boot log · kindling");
  await router.push("/events?kind=offer");
  expect(ask).toHaveBeenCalledTimes(1);
  ask.mockReturnValueOnce(true);
  await router.push("/");
  expect(router.currentRoute.value.path).toBe("/");
  await router.push("/policy");
  expect(ask).toHaveBeenCalledTimes(2);
  expect(closing()).toBe(false);
});
