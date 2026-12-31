import { expect, screen, waitFor, within } from "storybook/test";
import { fail, never, offline, ok, requests } from "../../../.storybook/kit/mockApi.js";
import { sockets } from "../../../.storybook/kit/mockSocket.js";
import { facets, host, hostList, hosts } from "../test/fixtures/api.js";
import Devices from "./Devices.vue";

export default { title: "Pages/Machines", component: Devices, parameters: { route: "/devices", docs: { story: { height: "48rem" } } } };

const [ONE, TWO, THREE, FOUR] = hosts().map((h) => h.mac);
const says = (type, data) => sockets.at(-1).receive({ type, data });
const asked = (path) => requests.filter((r) => r.path === path);
const pick = (canvas, mac) => canvas.findByRole("checkbox", { name: `Select ${mac}` });
/** The server does the search and the tag. */
const searching = ({ query }) => {
  const found = hosts().filter((h) => (!query.search || JSON.stringify(h).includes(query.search)) && (!query.tag || h.tags.includes(query.tag)));
  return ok(hostList(found));
};

export const Default = {
  play: async ({ canvas }) => {
    await expect(await canvas.findByText("4 machines")).toBeVisible();
    await expect(canvas.getByRole("link", { name: ONE })).toHaveAttribute("href", `/devices/${ONE}`);
    await expect(canvas.getByText("pinned → local-disk")).toBeVisible();
    await expect(canvas.getByText("once → rescue")).toBeVisible();
  },
};

export const Loading = {
  parameters: { api: { "GET /api/hosts": never } },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("status")).toHaveTextContent("Loading…");
  },
};

export const Failed = {
  parameters: { api: { "GET /api/hosts": () => (asked("/api/hosts").length === 1 ? fail(500, "could not open the database") : ok(hostList())) } },
  play: async ({ canvas, userEvent }) => {
    await expect(await canvas.findByText("Could not load the machines.")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(await canvas.findByText("4 machines")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(asked("/api/hosts")).toHaveLength(3));
    await expect(canvas.queryByRole("alert")).not.toBeInTheDocument();
  },
};

/** A new server, which is not the same as a search that found nothing. */
export const Empty = {
  parameters: { api: { "GET /api/hosts": () => ok(hostList([])), "GET /api/facets": () => ok({ tags: [], vendors: [], arches: [] }) } },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText(/No machines yet\./)).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
  },
};

/** The filters are in the address, so a reload, Back and a link keep them. */
export const Filters = {
  parameters: { api: { "GET /api/hosts": searching } },
  play: async ({ canvas, userEvent }) => {
    await canvas.findByText("4 machines");
    await userEvent.type(canvas.getByRole("searchbox"), "lab-02");
    await expect(await canvas.findByText("1 machine")).toBeVisible();
    await userEvent.type(canvas.getByRole("searchbox"), "x");
    await expect(await canvas.findByText("No machines match. Clear the filters to see all of them.")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Clear filters" }));
    await expect(canvas.getByRole("searchbox")).toHaveFocus();
    await expect(await canvas.findByText("4 machines")).toBeVisible();

    const chip = canvas.getByRole("button", { name: "Example Computers 2" });
    await userEvent.click(chip);
    await expect(chip).toHaveAttribute("aria-pressed", "true");
    await expect(await canvas.findByText("2 of 4 machines")).toBeVisible();
    await userEvent.click(chip);
    await userEvent.click(canvas.getByRole("button", { name: "arm64-uefi 1" }));
    await expect(canvas.getByRole("link", { name: FOUR })).toBeVisible();
    await expect(canvas.queryByRole("link", { name: ONE })).not.toBeInTheDocument();
  },
};

export const FiltersInTheAddress = {
  parameters: { route: "/devices?tag=hold", api: { "GET /api/hosts": searching } },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText("1 machine")).toBeVisible();
    await expect(canvas.getByRole("button", { name: "hold 1" })).toHaveAttribute("aria-pressed", "true");
    // Under a filter only the server can say whether a changed machine still belongs.
    says("host", host({ mac: TWO, tags: [] }));
    await waitFor(() => expect(asked("/api/hosts")).toHaveLength(2), { timeout: 2000 });
  },
};

/** A slow answer to an older search does not replace a newer one, and neither does its failure. */
export const SlowSearch = {
  parameters: {
    api: {
      "GET /api/hosts": async (request) => {
        if (!["a", "b"].includes(request.query.search)) return searching(request);
        await new Promise((done) => setTimeout(done, 700));
        return request.query.search === "a" ? ok(hostList([host({ mac: "02:00:00:00:00:0a" })])) : fail(500, "Too late.");
      },
    },
  },
  play: async ({ canvas, userEvent }) => {
    await canvas.findByText("4 machines");
    const box = canvas.getByRole("searchbox");
    for (const letter of ["a", "b"]) {
      await userEvent.type(box, letter);
      await waitFor(() => expect(asked("/api/hosts").at(-1).query.search).toBe(letter));
      await userEvent.clear(box);
    }
    await userEvent.type(box, "lab-01");
    await expect(await canvas.findByText("1 machine")).toBeVisible();
    await new Promise((done) => setTimeout(done, 800));
    await expect(canvas.getByRole("link", { name: ONE })).toBeVisible();
    await expect(canvas.queryByText("Could not load the machines.")).not.toBeInTheDocument();
  },
};

/** More than one page of them. */
export const TooManyToList = {
  parameters: { api: { "GET /api/hosts": () => ok(hostList(hosts(), 812)) } },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText("Only the first 4 are listed here. Search to find one that is not.")).toBeVisible();
    await expect(canvas.getByText("4 of 812 machines")).toBeVisible();
  },
};

/** A machine that a filter hides is not left selected, to be changed without anybody seeing it. */
export const SelectionFollowsTheFilter = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("checkbox", { name: "Select every machine listed" }));
    await expect(await canvas.findByText("4 selected")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Example Computers 2" }));
    await expect(await canvas.findByText("2 selected")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Example Computers 2" }));
    await expect(canvas.getByText("2 selected")).toBeVisible();

    await userEvent.click(await pick(canvas, ONE));
    await userEvent.click(await pick(canvas, THREE));
    await expect(canvas.getByText("2 selected")).toBeVisible();
    await userEvent.click(canvas.getByRole("checkbox", { name: "Select every machine listed" }));
    await userEvent.click(canvas.getByRole("checkbox", { name: "Select every machine listed" }));
    await expect(canvas.queryByText(/ selected$/)).not.toBeInTheDocument();
    await userEvent.click(await pick(canvas, ONE));
    await userEvent.click(canvas.getByRole("button", { name: "Clear the selection" }));
    await expect(canvas.getByRole("searchbox")).toHaveFocus();
  },
};

/** The machines are listed by address, with what forgetting them means. */
export const Forget = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await pick(canvas, ONE));
    await userEvent.click(await pick(canvas, TWO));
    await userEvent.click(canvas.getByRole("button", { name: "Forget these machines" }));
    const dialog = within(await screen.findByRole("alertdialog", { name: "Forget these machines" }));
    await expect(within(dialog.getByRole("list", { name: "The machines this is about" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual([ONE, TWO]);
    await expect(dialog.getByText(/erases everything on their disks/)).toBeVisible();
    await userEvent.click(dialog.getByRole("button", { name: "Forget these machines" }));
    await expect(await screen.findByText("2 machines changed.")).toBeInTheDocument();
    await expect(asked("/api/hosts/bulk")[0].body).toEqual({ macs: [ONE, TWO], action: "forget", tags: [] });
    await waitFor(() => expect(canvas.queryByText("2 selected")).not.toBeInTheDocument());
  },
};

export const PinMany = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await pick(canvas, ONE));
    await userEvent.click(await pick(canvas, TWO));
    await userEvent.click(canvas.getByRole("button", { name: "Pin to a profile" }));
    await userEvent.selectOptions(await screen.findByLabelText("Profile"), "ubuntu-2404");
    await expect(screen.getByText(/everything on the disks of 2 machines is erased/)).toBeVisible();
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Pin to a profile" }));
    await waitFor(() => expect(asked("/api/hosts/bulk")[0]?.body).toEqual({ macs: [ONE, TWO], action: "pin", profile: "ubuntu-2404", tags: [] }));
  },
};

/** Tags are typed before there is anything to press. */
export const TagMany = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await pick(canvas, ONE));
    await userEvent.click(canvas.getByRole("button", { name: "Add tags" }));
    const dialog = within(await screen.findByRole("dialog"));
    await expect(dialog.getByRole("button", { name: "Add tags" })).toBeDisabled();
    await expect(dialog.getByLabelText("Tags, separated by commas")).toHaveFocus();
    await userEvent.keyboard("hold, lab");
    await userEvent.click(dialog.getByRole("button", { name: "Add tags" }));
    await expect(await screen.findByText("1 machine changed.")).toBeInTheDocument();
    await expect(asked("/api/hosts/bulk")[0].body).toEqual({ macs: [ONE], action: "tag", tags: ["hold", "lab"] });
  },
};

/** One was refused. The notice stays until it is read, and that machine stays selected. */
export const SomeRefused = {
  parameters: {
    api: {
      "POST /api/hosts/bulk": () => ok({ changed: 1, total: 2, results: [{ mac: ONE, ok: true }, { mac: TWO, ok: false, error: "no machine with that address has been seen" }] }),
    },
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await pick(canvas, ONE));
    await userEvent.click(await pick(canvas, TWO));
    await userEvent.click(canvas.getByRole("button", { name: "Remove the pin" }));
    await expect(await screen.findByText("This removes the override and lets the rules decide again.")).toBeVisible();
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove the pin" }));
    await expect(await screen.findByRole("alert")).toHaveTextContent(`1 of 2 machines changed.${TWO}: no machine with that address`);
    await waitFor(() => expect(canvas.getByText("1 selected")).toBeVisible());
    await expect(await pick(canvas, TWO)).toBeChecked();
  },
};

export const BulkFailed = {
  parameters: { api: { "POST /api/hosts/bulk": offline, "GET /api/policy": offline } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await pick(canvas, ONE));
    await userEvent.click(canvas.getByRole("button", { name: "Boot once" }));
    await expect(await screen.findByText(/The profiles could not be loaded/)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await userEvent.click(canvas.getByRole("button", { name: "Forget these machines" }));
    await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Forget these machines" }));
    await expect(await screen.findByText(/This server is not answering/)).toBeInTheDocument();
    await expect(screen.getByRole("alertdialog")).toBeVisible();
  },
};

/** Rows change where they are; a machine that is new is fetched. */
export const Live = {
  parameters: {
    api: { "GET /api/hosts": () => ok(hostList(asked("/api/hosts").length === 1 ? hosts() : [host({ mac: "02:00:00:11:22:05", hostname: "new-one" }), ...hosts()])) },
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await pick(canvas, TWO));
    says("host", host({ mac: TWO, hostname: "renamed" }));
    await expect(await canvas.findByText("renamed")).toBeVisible();
    await expect(canvas.getAllByRole("row")[2]).toHaveTextContent("renamed");
    await expect(canvas.getByText("1 selected")).toBeVisible();

    says("host", host({ mac: "02:00:00:11:22:05" }));
    await expect(await canvas.findByText("new-one", {}, { timeout: 2000 })).toBeVisible();
    await expect(canvas.getByText("new-one").closest("tr")).toHaveClass("arrived");
    // Shown again after a filter, it is not new again.
    await userEvent.click(canvas.getByRole("button", { name: "x64-uefi 3" }));
    await expect(canvas.getByText("new-one").closest("tr")).not.toHaveClass("arrived");

    says("host.forgotten", { mac: TWO });
    await waitFor(() => expect(canvas.queryByRole("link", { name: TWO })).not.toBeInTheDocument());
    await expect(canvas.queryByText("1 selected")).not.toBeInTheDocument();
    says("policy", { reloaded: true });
    await waitFor(() => expect(asked("/api/facets").length).toBeGreaterThan(2), { timeout: 2000 });
  },
};

/** The server goes away while the page is open: what is known stays on it. */
export const ServerGoneMeanwhile = {
  parameters: {
    api: Object.fromEntries(
      Object.entries({ "/api/hosts": () => hostList(), "/api/facets": facets, "/api/policy": () => ({ profiles: [] }) }).map(([path, body]) => [
        `GET ${path}`,
        () => (asked(path).length === 1 ? ok(body()) : fail(502, "Bad gateway")),
      ]),
    ),
  },
  play: async ({ canvas }) => {
    await canvas.findByText("4 machines");
    says("host", host({ boot_count: 9 }));
    says("policy", { reloaded: true });
    says("resync", { missed: 1 });
    await waitFor(() => expect(asked("/api/hosts")).toHaveLength(2), { timeout: 2000 });
    await waitFor(() => expect(asked("/api/facets").length).toBeGreaterThan(2), { timeout: 2000 });
    await expect(canvas.getByText("4 machines")).toBeVisible();
    await expect(canvas.queryByRole("alert")).not.toBeInTheDocument();
  },
};

export const Phone = {
  globals: { viewport: { value: "phone320" } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await pick(canvas, ONE));
    await expect(canvas.getByText("1 selected")).toBeVisible();
  },
};
