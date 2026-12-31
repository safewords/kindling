import { expect, waitFor } from "storybook/test";
import { fail, never, offline, ok, requests } from "../../../.storybook/kit/mockApi.js";
import { sockets } from "../../../.storybook/kit/mockSocket.js";
import { ago, event, status } from "../test/fixtures/api.js";
import Dashboard from "./Dashboard.vue";

export default { title: "Pages/Overview", component: Dashboard, parameters: { docs: { story: { height: "48rem" } } } };

const says = (type, data) => sockets.at(-1).receive({ type, data });
const asked = (path) => requests.filter((r) => r.path === path).length;
const broken = () => fail(500, "could not open the database");

export const Default = {
  play: async ({ canvas }) => {
    await expect(await canvas.findByText("healthy")).toBeVisible();
    await expect(canvas.getByRole("link", { name: /machines known/ })).toHaveTextContent("4");
    await expect(canvas.getByText("revision 12")).toBeVisible();
    // No page is about an IP address, so it is not a link.
    await expect(canvas.queryByRole("link", { name: "ip:192.0.2.77" })).not.toBeInTheDocument();
  },
};

/** Nothing is known yet, which is not the same as nothing working. */
export const Loading = {
  parameters: { api: { "GET /api/status": never } },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("asking the server")).toBeVisible();
    await expect(canvas.queryByText("degraded")).not.toBeInTheDocument();
    await expect(canvas.getByRole("link", { name: /machines known/ })).toHaveTextContent("—");
  },
};

export const Failed = {
  parameters: { api: { "GET /api/status": offline } },
  play: async ({ canvas, userEvent }) => {
    await expect(await canvas.findByText("Could not load the state of this server.")).toBeVisible();
    await expect(canvas.getByText("not known")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(asked("/api/status")).toBe(2));
    await expect(await canvas.findByText("Could not load the state of this server.")).toBeVisible();
  },
};

/** A new server. */
export const Empty = {
  parameters: {
    api: {
      "GET /api/status": () => ok(status({ rules: { ...status().rules, revision: null, rules: 0, profiles: 0 } })),
      "GET /api/hosts": () => ok({ data: [], total: 0 }),
      "GET /api/events": () => ok({ data: [] }),
    },
  },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText(/Nothing has booted through here yet/)).toBeVisible();
    await expect(canvas.getByRole("link", { name: /machines known/ })).toHaveTextContent("0");
  },
};

/** The database is down. The status still answers, and says what still works. */
export const InventoryUnreachable = {
  parameters: {
    api: {
      "GET /api/status": () => ok(status({ inventory: { status: "unreachable" }, inventory_error: "unable to open database file: /srv/kindling/storage/kindling.db" })),
      "GET /api/hosts": broken,
      "GET /api/events": () => (asked("/api/events") === 1 ? broken() : ok({ data: [event({ id: 90, mac: "02:00:00:11:22:03" })] })),
    },
  },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText("The inventory is unreachable.")).toBeVisible();
    await expect(canvas.getByText("degraded")).toBeVisible();
    await expect(canvas.getByText("The boot log could not be read.")).toBeVisible();
    await expect(canvas.getByText(/unable to open database file/)).toBeVisible();
    says("event", event({ id: 101 }));
    await expect(await canvas.findByRole("link", { name: "02:00:00:11:22:01" })).toBeVisible();
  },
};

/** The database is back, and so is the log. */
export const InventoryBack = {
  parameters: InventoryUnreachable.parameters,
  play: async ({ canvas }) => {
    await expect(await canvas.findByText("The boot log could not be read.")).toBeVisible();
    says("resync", { missed: 1 });
    await expect(await canvas.findByRole("link", { name: "02:00:00:11:22:03" })).toBeVisible();
  },
};

/** The newest policy is not the one that is running. */
export const PolicyDoesNotLoad = {
  parameters: {
    session: { server: "", base: "", version: "" },
    api: {
      "GET /api/status": () =>
        ok(status({ inventory: { status: "unreachable" }, rules: { ...status().rules, last_reload_error: { at: ago(2), error: "rule `install`: `ubuntu` is not a profile" } } })),
    },
  },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText(/`ubuntu` is not a profile/)).toBeVisible();
    await expect(canvas.getByRole("link", { name: "Open the policy editor" })).toHaveAttribute("href", "/policy");
  },
};

/** Rows arrive as they happen, once each, and the counts are asked for again. */
export const Live = {
  play: async ({ canvas }) => {
    await canvas.findByText("healthy");
    const rows = canvas.getAllByRole("row").length;
    says("event", event({ id: 101, mac: "02:00:00:11:22:09" }));
    says("event", event({ id: 101, mac: "02:00:00:11:22:09" }));
    await expect(await canvas.findByRole("link", { name: "02:00:00:11:22:09" })).toBeVisible();
    await expect(canvas.getAllByRole("row")).toHaveLength(rows + 1);
    says("host", {});
    says("policy", { reloaded: true });
    await waitFor(() => expect(asked("/api/status")).toBe(2), { timeout: 2000 });
    says("resync", { missed: 3 });
    await waitFor(() => expect(asked("/api/events")).toBe(2));
    await expect(await canvas.findByRole("link", { name: "02:00:00:11:22:09" })).toBeVisible();
  },
};

/** A refresh nobody asked for fails quietly: what is on screen is still the last known. */
export const ServerGoneMeanwhile = {
  parameters: {
    api: { "GET /api/status": () => (requests.filter((r) => r.path === "/api/status").length === 1 ? ok(status()) : fail(502, "Bad gateway")) },
  },
  play: async ({ canvas }) => {
    await canvas.findByText("healthy");
    says("resync", { missed: 1 });
    says("host", {});
    await waitFor(() => expect(asked("/api/status")).toBe(3), { timeout: 2000 });
    await expect(canvas.getByText("healthy")).toBeVisible();
    await expect(canvas.queryByRole("alert")).not.toBeInTheDocument();
  },
};

export const Phone = { globals: { viewport: { value: "phone320" } }, play: async ({ canvas }) => void (await canvas.findByText("healthy")) };
