import { expect, waitFor } from "storybook/test";
import { fail, never, ok, requests } from "../../../.storybook/kit/mockApi.js";
import { sockets } from "../../../.storybook/kit/mockSocket.js";
import { event, events } from "../test/fixtures/api.js";
import Events from "./Events.vue";

export default { title: "Pages/Boot log", component: Events, parameters: { route: "/events", docs: { story: { height: "40rem" } } } };

const says = (type, data) => sockets.at(-1).receive({ type, data });
const asked = () => requests.filter((r) => r.path === "/api/events").length;

/** The kinds narrow what is here. */
export const Default = {
  play: async ({ canvas, userEvent }) => {
    await expect(await canvas.findByText("served the script for `ubuntu-2404`")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "refusals" }));
    await expect(canvas.getByRole("button", { name: "refusals" })).toHaveAttribute("aria-pressed", "true");
    await expect(canvas.getAllByRole("row")).toHaveLength(2);
    await userEvent.click(canvas.getByRole("button", { name: "everything" }));
    await expect(canvas.getAllByRole("row")).toHaveLength(6);
  },
};

/** The kind is in the address, so a reload and a link keep it. */
export const KindInTheAddress = {
  parameters: { route: "/events?kind=offer" },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText("offered ipxe.efi")).toBeVisible();
    await expect(canvas.getAllByRole("row")).toHaveLength(2);
  },
};

export const UnknownKindInTheAddress = {
  parameters: { route: "/events?kind=lost" },
  play: async ({ canvas }) => {
    await canvas.findByText("offered ipxe.efi");
    await expect(canvas.getByRole("button", { name: "everything" })).toHaveAttribute("aria-pressed", "true");
  },
};

export const Loading = { parameters: { api: { "GET /api/events": never } } };

export const Failed = {
  parameters: { api: { "GET /api/events": () => (asked() === 1 ? fail(500, "could not open the database") : ok({ data: events() })) } },
  play: async ({ canvas, userEvent }) => {
    await expect(await canvas.findByText("Could not load the boot log.")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(await canvas.findByText("offered ipxe.efi")).toBeVisible();
  },
};

export const Empty = {
  parameters: { api: { "GET /api/events": () => ok({ data: [] }) } },
  play: async ({ canvas, userEvent }) => {
    await expect(await canvas.findByText(/Nothing has asked to boot yet/)).toBeVisible();
    // Filtered to nothing is something else, with a way back.
    await userEvent.click(canvas.getByRole("button", { name: "scripts served" }));
    await expect(canvas.getByText(/No scripts served among the newest 300 rows/)).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Show everything" }));
    await expect(canvas.getByRole("heading", { name: "Boot log" })).toHaveFocus();
    says("event", event());
    await expect(await canvas.findByText("served the script for `ubuntu-2404`")).toBeVisible();
  },
};

/** Unticked, the table holds still and says how many it has not shown. */
export const Follow = {
  play: async ({ canvas, userEvent }) => {
    await canvas.findByText("offered ipxe.efi");
    const follow = canvas.getByRole("checkbox", { name: "follow" });
    says("event", event({ id: 101, detail: "the first new one" }));
    says("event", event({ id: 101, detail: "the first new one" }));
    await expect(await canvas.findAllByText("the first new one")).toHaveLength(1);

    await userEvent.click(follow);
    says("event", event({ id: 102, detail: "the second new one" }));
    says("resync", { missed: 1 });
    await expect(await canvas.findByText("1 new")).toBeVisible();
    await expect(canvas.queryByText("the second new one")).not.toBeInTheDocument();
    await expect(asked()).toBe(1);
    // Asked again whatever was counted: a connection lost while paused counts nothing.
    await userEvent.click(follow);
    await waitFor(() => expect(asked()).toBe(2));
    says("resync", { missed: 1 });
    await waitFor(() => expect(asked()).toBe(3));
  },
};

/** The oldest fall off the end. */
export const Full = {
  parameters: { api: { "GET /api/events": () => ok({ data: Array.from({ length: 300 }, (_, i) => event({ id: 1000 - i, detail: `row ${1000 - i}` })) }) } },
  play: async ({ canvas }) => {
    await canvas.findByText("row 701");
    says("event", event({ id: 1001, detail: "row 1001" }));
    await canvas.findByText("row 1001");
    await waitFor(() => expect(canvas.queryByText("row 701")).not.toBeInTheDocument());
  },
};

export const ServerGoneMeanwhile = {
  parameters: { api: { "GET /api/events": () => (asked() === 1 ? ok({ data: events() }) : fail(502, "Bad gateway")) } },
  play: async ({ canvas }) => {
    await canvas.findByText("offered ipxe.efi");
    says("resync", { missed: 1 });
    await waitFor(() => expect(asked()).toBe(2));
    await expect(canvas.queryByRole("alert")).not.toBeInTheDocument();
    await expect(canvas.getByText("offered ipxe.efi")).toBeVisible();
  },
};

export const Phone = { globals: { viewport: { value: "phone320" } }, play: async ({ canvas }) => void (await canvas.findByText("offered ipxe.efi")) };
