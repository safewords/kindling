import { expect } from "storybook/test";
import { event, events } from "../test/fixtures/api.js";
import EventTable from "./EventTable.vue";

export default { title: "Machines/EventTable", component: EventTable, args: { label: "Boot log", rows: events() } };

export const Default = {
  play: async ({ canvas }) => {
    await expect(canvas.getAllByRole("link", { name: "02:00:00:11:22:01" })[0]).toHaveAttribute("href", "/devices/02:00:00:11:22:01");
    // TFTP has no hardware address in it, and there is no page about an IP address.
    await expect(canvas.getByText("ip:192.0.2.77")).toBeVisible();
    await expect(canvas.queryByRole("link", { name: "ip:192.0.2.77" })).not.toBeInTheDocument();
  },
};

/** On the page of one machine. */
export const OneMachine = { args: { machine: false, decision: false } };

/** The first row came over the live feed. */
export const Arrived = {
  args: { arrived: new Set([100]) },
  play: async ({ canvas }) => {
    await expect(canvas.getAllByRole("row")[1]).toHaveClass("arrived");
    await expect(canvas.getAllByRole("row")[2]).not.toHaveClass("arrived");
  },
};

export const Empty = { args: { rows: [], empty: "Nothing recorded yet." } };

/** It scrolls inside its own frame, so the page does not. */
export const LongOnAPhone = {
  args: { rows: [event({ profile: "a-profile-with-a-long-name", rule: "a-rule-with-a-very-long-name-indeed", detail: "x".repeat(300) })] },
  globals: { viewport: { value: "phone320" } },
};
