import { ref } from "vue";
import { expect, screen, waitFor, within } from "storybook/test";
import { fail, never, offline, ok, requests } from "../../../.storybook/kit/mockApi.js";
import { sockets } from "../../../.storybook/kit/mockSocket.js";
import { session } from "../lib/api.js";
import { decision, event, host } from "../test/fixtures/api.js";
import Device from "./Device.vue";

const MAC = "02:00:00:11:22:01";

export default {
  title: "Pages/Machine",
  component: Device,
  args: { mac: MAC },
  parameters: { route: `/devices/${MAC}`, docs: { story: { height: "56rem" } } },
};

const says = (type, data) => sockets.at(-1).receive({ type, data });
const sent = (method, path) => requests.filter((r) => r.method === method && decodeURIComponent(r.path) === path);
const answers = (row, rows = []) => ({ "GET /api/hosts/:mac": () => ok({ host: host(row), events: rows }) });
const ready = (canvas) => canvas.findByText("from the rule");

export const Default = {
  play: async ({ canvas, userEvent }) => {
    await ready(canvas);
    await expect(canvas.getByRole("heading", { level: 1, name: MAC })).toBeVisible();
    await expect(canvas.getByText("4 boots here")).toBeVisible();
    await userEvent.click(canvas.getByText(/^every rule, and why/));
    await expect(canvas.getByText(/^no match: product is/)).toBeVisible();
    await userEvent.click(canvas.getByText("the script it would be served"));
    await expect(canvas.getByText(/#!ipxe/)).toBeVisible();
    // The answer is about this machine as it is known, so everything known is sent.
    await expect(sent("POST", "/api/rules/test")[0].body).toMatchObject({ mac: MAC, client_ip: "192.0.2.51", asset: "ASSET-0001", stage: "ipxe" });
  },
};

export const Loading = { parameters: { api: { "GET /api/hosts/:mac": never } } };

export const NeverSeen = {
  parameters: { api: { "GET /api/hosts/:mac": () => fail(404, `no machine ${MAC}`) } },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText(/No machine with that address has been seen here/)).toBeVisible();
    // Nothing is asked about a machine that is not there.
    says("policy", { reloaded: true });
    await new Promise((done) => setTimeout(done, 700));
    await expect(sent("POST", "/api/rules/test")).toHaveLength(0);
    // It asks to boot while the page is open.
    says("host", host({ boot_count: 0 }));
    await expect(await canvas.findByText("never booted here")).toBeVisible();
  },
};

/** A server that is not answering is not a machine that does not exist. */
export const Failed = {
  parameters: { api: { "GET /api/hosts/:mac": offline } },
  play: async ({ canvas, userEvent }) => {
    await expect(await canvas.findByText("Could not load this machine.")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(sent("GET", `/api/hosts/${MAC}`)).toHaveLength(2));
    await canvas.findByText("Could not load this machine.");
  },
};

/** A machine that has said almost nothing about itself. */
export const Unknown = {
  parameters: {
    api: {
      ...answers({ vendor: null, product: null, device_class: "unknown", hostname: null, serial: null, asset: null, uuid: null, manufacturer: null, last_ip: null, tags: [], boot_count: 1 }),
      "POST /api/rules/test": () => ok(decision({ profile: null, source: "none", reason: "No rule matched and there is no default profile." }, { script: null })),
    },
  },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText("from the none")).toBeVisible();
    await expect(canvas.getByText("nothing")).toBeVisible();
    await expect(canvas.getByText("1 boot here")).toBeVisible();
    await expect(canvas.getByText("unknown vendor")).toBeVisible();
    await expect(canvas.getByText("Nothing recorded yet.")).toBeVisible();
  },
};

/** The answer is worked out apart from the rest, and can be asked for again. */
export const CannotWorkItOut = {
  parameters: { api: { "POST /api/rules/test": () => (sent("POST", "/api/rules/test").length === 1 ? fail(500, "No.") : ok(decision())) } },
  play: async ({ canvas, userEvent }) => {
    await expect(await canvas.findByText(/Could not work it out/)).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await ready(canvas);
  },
};

/** What a pin does is said before it is set, with the machine's address in it. */
export const Pin = {
  play: async ({ canvas, userEvent }) => {
    await ready(canvas);
    await userEvent.click(canvas.getByRole("button", { name: "Pin…" }));
    const dialog = within(await screen.findByRole("dialog", { name: `Pin ${MAC}` }));
    await userEvent.selectOptions(dialog.getByLabelText("Profile"), "ubuntu-2404");
    await expect(dialog.getByText(new RegExp(`everything on the disks of ${MAC} is erased`))).toBeVisible();
    await userEvent.click(dialog.getByRole("button", { name: "Pin it" }));
    await expect(await screen.findByText("Pinned to ubuntu-2404.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await expect(sent("POST", `/api/hosts/${MAC}/pin`)[0].body).toEqual({ profile: "ubuntu-2404" });
  },
};

/** Refused: the dialog stays, with what was chosen. */
export const BootOnceRefused = {
  parameters: { api: { "POST /api/hosts/:mac/once": () => fail(400, "`rescue` is not a profile") } },
  play: async ({ canvas, userEvent }) => {
    await ready(canvas);
    await userEvent.click(canvas.getByRole("button", { name: "Boot once…" }));
    await userEvent.selectOptions(await screen.findByLabelText("Profile"), "rescue");
    await userEvent.click(screen.getByRole("button", { name: "Set it" }));
    await expect(await screen.findByText("`rescue` is not a profile")).toBeInTheDocument();
    await expect(screen.getByLabelText("Profile")).toHaveValue("rescue");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  },
};

export const BootOnce = {
  play: async ({ canvas, userEvent }) => {
    await ready(canvas);
    await userEvent.click(canvas.getByRole("button", { name: "Boot once…" }));
    await userEvent.click(await screen.findByRole("button", { name: "Set it" }));
    await expect(await screen.findByText("Next boot only: local-disk.")).toBeInTheDocument();
  },
};

/** The profiles could not be read with the page, so opening the dialog asks again. */
export const ProfilesNotLoaded = {
  parameters: { api: { "GET /api/policy": offline } },
  play: async ({ canvas, userEvent }) => {
    await ready(canvas);
    await userEvent.click(canvas.getByRole("button", { name: "Pin…" }));
    await expect(await screen.findByText(/The profiles could not be loaded/)).toBeVisible();
    await expect(screen.getByRole("button", { name: "Pin it" })).toBeDisabled();
    await expect(sent("GET", "/api/policy")).toHaveLength(2);
  },
};

export const Pinned = {
  parameters: { api: answers({ pinned_profile: "rescue" }) },
  play: async ({ canvas, userEvent }) => {
    await ready(canvas);
    await userEvent.click(canvas.getByRole("button", { name: "Pin…" }));
    await expect(await screen.findByLabelText("Profile")).toHaveValue("rescue");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await userEvent.click(canvas.getByRole("button", { name: "Remove the pin" }));
    await expect(await screen.findByText("Pin removed.")).toBeInTheDocument();
    await waitFor(() => expect(canvas.getByRole("heading", { level: 1 })).toHaveFocus());
  },
};

export const NextBootOnly = {
  parameters: { api: { ...answers({ once_profile: "rescue", pinned_profile: "local-disk" }), "DELETE /api/hosts/:mac/once": () => (sent("DELETE", `/api/hosts/${MAC}/once`).length === 1 ? fail(500, "Not now.") : ok({})) } },
  play: async ({ canvas, userEvent }) => {
    await ready(canvas);
    const clear = canvas.getByRole("button", { name: "Clear the one-shot" });
    await userEvent.click(clear);
    await expect(await screen.findByText("Not now.")).toBeInTheDocument();
    await expect(clear).toHaveFocus();
    await userEvent.click(clear);
    await expect(await screen.findByText("One-shot cleared.")).toBeInTheDocument();
  },
};

/** Several at once with commas. What was typed stays when it was refused, and one press is one change. */
export const Tags = {
  parameters: { api: { "POST /api/hosts/:mac/tags": () => (sent("POST", `/api/hosts/${MAC}/tags`).length === 1 ? fail(500, "Not now.") : ok({})) } },
  play: async ({ canvas, userEvent }) => {
    await ready(canvas);
    const box = canvas.getByLabelText("Add tags, separated by commas");
    await userEvent.type(box, " {Enter}");
    await userEvent.type(box, "hold, rack-2{Enter}");
    await expect(await screen.findByText("Not now.")).toBeInTheDocument();
    await expect(box).toHaveValue(" hold, rack-2");
    const add = canvas.getByRole("button", { name: "Add" });
    add.click();
    add.click();
    await expect(await screen.findByText("Tagged hold, rack-2.")).toBeInTheDocument();
    await waitFor(() => expect(box).toHaveValue(""));
    const posts = sent("POST", `/api/hosts/${MAC}/tags`);
    await expect(posts).toHaveLength(2);
    await expect(posts[1].body).toEqual({ add: ["hold", "rack-2"], remove: [] });
    await userEvent.click(canvas.getByRole("button", { name: "Remove the tag lab" }));
    await expect(await screen.findByText("Removed lab.")).toBeInTheDocument();
    await waitFor(() => expect(box).toHaveFocus());
  },
};

export const RemovingATagFailed = {
  parameters: { api: { "POST /api/hosts/:mac/tags": () => fail(500, "Not now.") } },
  play: async ({ canvas, userEvent }) => {
    await ready(canvas);
    await userEvent.click(canvas.getByRole("button", { name: "Remove the tag lab" }));
    await expect(await screen.findByText("Not now.")).toBeInTheDocument();
    await expect(canvas.getByRole("button", { name: "Remove the tag lab" })).toHaveFocus();
  },
};

/** The title names the machine; the text says what goes, and what the next boot may do. */
export const Forget = {
  parameters: { api: { "DELETE /api/hosts/:mac": () => (sent("DELETE", `/api/hosts/${MAC}`).length === 1 ? fail(500, "Not now.") : { status: 204 }) } },
  play: async ({ canvas, userEvent }) => {
    await ready(canvas);
    await userEvent.click(canvas.getByRole("button", { name: "Forget…" }));
    await expect(await screen.findByRole("alertdialog", { name: `Forget ${MAC}?` })).toHaveTextContent("This cannot be undone.");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());

    await userEvent.click(canvas.getByRole("button", { name: "Forget…" }));
    await userEvent.click(await screen.findByRole("button", { name: "Forget it" }));
    await expect(await screen.findByText("Not now.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Forget it" }));
    await expect(await screen.findByText(/^Forgotten\. Its next boot/)).toBeInTheDocument();
    // The page's own news of it is not news.
    says("host.forgotten", { mac: MAC });
    await expect(canvas.queryByText(/No machine with that address/)).not.toBeInTheDocument();
  },
};

/** Somebody else forgot it while a dialog about it was open. */
export const ForgottenElsewhere = {
  play: async ({ canvas, userEvent }) => {
    await ready(canvas);
    says("host.forgotten", { mac: "02:00:00:11:22:02" });
    await userEvent.click(canvas.getByRole("button", { name: "Pin…" }));
    await screen.findByRole("dialog");
    session.lastWrite = 0;
    says("host.forgotten", { mac: MAC });
    await expect(await canvas.findByText(/No machine with that address/)).toBeVisible();
    await expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await expect(screen.getByText(/was forgotten elsewhere/)).toBeInTheDocument();
    says("policy", { reloaded: true });
    // And it is back, with no dialog waiting for it.
    says("host", host());
    await canvas.findByText("4 boots here");
    await expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  },
};

/** The page follows the machine. The address bar takes any spelling of it. */
export const Live = {
  args: { mac: "02-00-00-11-22-01" },
  play: async ({ canvas }) => {
    await ready(canvas);
    says("host", host({ mac: "02:00:00:11:22:02", boot_count: 90 }));
    says("host", host({ boot_count: 5 }));
    await expect(await canvas.findByText("5 boots here")).toBeVisible();
    says("event", event({ id: 101, detail: "a new one" }));
    says("event", event({ id: 101, detail: "a new one" }));
    says("event", event({ id: 102, mac: "ip:192.0.2.9", detail: "not this one" }));
    await expect(await canvas.findAllByText("a new one")).toHaveLength(1);
    await expect(canvas.queryByText("not this one")).not.toBeInTheDocument();
    await waitFor(() => expect(sent("POST", "/api/rules/test")).toHaveLength(2), { timeout: 2000 });
    says("policy", { reloaded: true });
    await waitFor(() => expect(sent("GET", "/api/policy")).toHaveLength(2));
    says("resync", { missed: 1 });
    await waitFor(() => expect(sent("GET", "/api/policy")).toHaveLength(3));
    await waitFor(() => expect(canvas.getByText("4 boots here")).toBeVisible());
  },
};

/** The server goes away while the page is open: what is known stays on it. */
export const ServerGoneMeanwhile = {
  parameters: { api: { "GET /api/hosts/:mac": () => (sent("GET", `/api/hosts/${MAC}`).length === 1 ? ok({ host: host(), events: [] }) : fail(502, "Bad gateway")), "GET /api/policy": () => (sent("GET", "/api/policy").length === 1 ? ok({ profiles: [] }) : fail(502, "Bad gateway")) } },
  play: async ({ canvas }) => {
    await ready(canvas);
    says("resync", { missed: 1 });
    says("policy", { reloaded: true });
    await waitFor(() => expect(sent("GET", `/api/hosts/${MAC}`)).toHaveLength(2));
    await expect(canvas.getByText("4 boots here")).toBeVisible();
    await expect(canvas.queryByRole("alert")).not.toBeInTheDocument();
  },
};

/** From one machine straight to another: a slow answer about the first is not shown as the second. */
export const AnotherMachine = {
  parameters: {
    api: {
      "GET /api/hosts/:mac": async ({ params }) => {
        if (params.mac !== MAC) return ok({ host: host({ mac: params.mac, boot_count: 9 }), events: [] });
        await new Promise((done) => setTimeout(done, 400));
        return sent("GET", `/api/hosts/${MAC}`).length % 2 ? ok({ host: host(), events: [] }) : fail(500, "Too late.");
      },
    },
  },
  render: () => ({
    components: { Device },
    setup: () => ({ mac: ref(MAC), other: "02:00:00:11:22:02", first: MAC }),
    template: `<button @click="mac = other">second</button> <button @click="mac = first">first</button><Device :mac="mac" />`,
  }),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "second" }));
    await expect(await canvas.findByText("9 boots here")).toBeVisible();
    await new Promise((done) => setTimeout(done, 500));
    await expect(canvas.getByText("9 boots here")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "first" }));
    await userEvent.click(canvas.getByRole("button", { name: "second" }));
    await new Promise((done) => setTimeout(done, 500));
    await expect(canvas.getByText("9 boots here")).toBeVisible();
    await expect(canvas.queryByText("Could not load this machine.")).not.toBeInTheDocument();
  },
};

/** A slow answer about the policy before the change does not replace the one after it. */
export const SlowPrediction = {
  parameters: {
    api: {
      "POST /api/rules/test": async () => {
        const first = sent("POST", "/api/rules/test").length === 1;
        await new Promise((done) => setTimeout(done, first ? 1200 : 0));
        return ok(decision({ reason: first ? "The old answer." : "The new answer." }));
      },
    },
  },
  play: async ({ canvas }) => {
    await waitFor(() => expect(sent("POST", "/api/rules/test")).toHaveLength(1));
    // The whole page is loaded again before the first answer has come.
    says("resync", { missed: 1 });
    await waitFor(() => expect(sent("POST", "/api/rules/test")).toHaveLength(2), { timeout: 2000 });
    await expect(await canvas.findByText("The new answer.", {}, { timeout: 2000 })).toBeVisible();
    await expect(canvas.queryByText("The old answer.")).not.toBeInTheDocument();
  },
};

export const LongText = {
  parameters: { api: answers({ hostname: "a-very-long-host-name-".repeat(6), product: "x".repeat(90), tags: ["a-very-long-tag-".repeat(5)], pinned_profile: "p".repeat(80) }, [event({ detail: "y".repeat(200) })]) },
  globals: { viewport: { value: "phone320" } },
  play: async ({ canvas }) => void (await ready(canvas)),
};
