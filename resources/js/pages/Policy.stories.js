import { useRouter } from "vue-router";
import { expect, fireEvent, screen, waitFor, within } from "storybook/test";
import { fail, never, offline, ok, requests } from "../../../.storybook/kit/mockApi.js";
import { sockets } from "../../../.storybook/kit/mockSocket.js";
import { session } from "../lib/api.js";
import { ago, decision, policy, revisions, rule, rules, written } from "../test/fixtures/api.js";
import Policy from "./Policy.vue";

export default { title: "Pages/Policy", component: Policy, parameters: { route: "/policy", docs: { story: { height: "56rem" } } } };

const says = (type, data) => sockets.at(-1).receive({ type, data });
const sent = (method, path) => requests.filter((r) => r.method === method && r.path === path);
const loads = () => sent("GET", "/api/policy").length;
const at = (tab) => ({ route: `/policy?tab=${tab}` });
const press = (name) => screen.getByRole("button", { name });
const stale = () => ({ status: 409, body: { message: "The policy has changed since you loaded it. Load it again and make your change to that." } });
const names = (canvas) => canvas.getAllByRole("switch").map((s) => s.getAttribute("aria-label"));

// --- rules ---

export const Default = {
  play: async ({ canvas, userEvent }) => {
    await expect(await canvas.findByRole("button", { name: "install-new-machines" })).toBeVisible();
    await expect(canvas.getByText("revision 12")).toBeVisible();
    const first = within(canvas.getAllByRole("listitem")[0]);
    await expect(first.getByText("+rack")).toBeVisible();
    await expect(first.getByText("−lab")).toBeVisible();
    await expect(first.getByText("role=storage")).toBeVisible();
    await expect(first.getByText("· carries on")).toBeVisible();

    await userEvent.type(canvas.getByRole("searchbox"), "no-INSTALL");
    await expect(names(canvas)).toEqual(["install-new-machines"]);
    await expect(press("Run install-new-machines earlier")).toBeDisabled();
    await expect(canvas.getByText("Clear the filter to change the order.")).toBeVisible();
    await userEvent.type(canvas.getByRole("searchbox"), "zzz");
    await expect(canvas.getByText("No rule matches “no-INSTALLzzz”.")).toBeVisible();
  },
};

/** The tab is in the address, so a reload and a link keep it. Back goes to the last one. */
export const Tabs = {
  play: async ({ canvas, userEvent }) => {
    await canvas.findByText("revision 12");
    await expect(canvas.getByRole("link", { name: "Rules" })).toHaveAttribute("aria-current", "page");
    await userEvent.click(canvas.getByRole("link", { name: "History" }));
    await expect(await canvas.findByText("Profile rescue added")).toBeVisible();
    await userEvent.click(canvas.getByRole("link", { name: "Profiles" }));
    await expect(await canvas.findByText("Rescue shell")).toBeVisible();
  },
};

export const UnknownTabInTheAddress = {
  parameters: at("lost"),
  play: async ({ canvas }) => void (await canvas.findByRole("button", { name: "New rule" })),
};

export const Loading = { parameters: { api: { "GET /api/policy": never } } };

export const Failed = {
  parameters: { api: { "GET /api/policy": () => (loads() === 1 ? fail(500, "could not open the database") : ok(policy())) } },
  play: async ({ canvas, userEvent }) => {
    await expect(await canvas.findByText("Could not load the policy.")).toBeVisible();
    await userEvent.click(press("Try again"));
    await expect(await canvas.findByText("revision 12")).toBeVisible();
  },
};

export const Empty = {
  parameters: { api: { "GET /api/policy": () => ok(policy({ revision: null, last_change: null, rules: [], profiles: [], bootloaders: {}, settings: { default_profile: null, timezone_offset_minutes: 0 } })) } },
  play: async ({ canvas, userEvent }) => {
    await expect(await canvas.findByText(/No rules yet, so every machine/)).toBeVisible();
    await userEvent.click(canvas.getByRole("link", { name: "Profiles" }));
    await expect(await canvas.findByText(/No profiles yet, so there is nothing to boot/)).toBeVisible();
    await expect(canvas.getByText("nothing")).toBeVisible();
  },
};

/** What is stored is broken, so what runs is older. */
export const DoesNotLoad = {
  parameters: { api: { "GET /api/policy": () => ok(policy({ last_error: { at: ago(2), error: "rule `install`: `ubuntu` is not a profile" } })) } },
  play: async ({ canvas }) => void (await canvas.findByText(/`ubuntu` is not a profile/)),
};

/** The rule moves and keeps the keyboard. At the end of the list the other arrow gets it. */
export const Reorder = {
  parameters: {
    api: {
      "GET /api/policy": () => {
        const order = sent("POST", "/api/policy/rules/reorder").at(-1)?.body.order;
        return ok(policy({ rules: order ? order.map((name) => rules().find((r) => r.name === name)) : rules() }));
      },
    },
  },
  play: async ({ canvas, userEvent }) => {
    await canvas.findByText("revision 12");
    press("Run install-new-machines earlier").click();
    // A second press while the first is on its way is not a second move.
    press("Run install-new-machines earlier").click();
    await expect(await screen.findByText("install-new-machines now runs 1 of 3.")).toBeInTheDocument();
    await waitFor(() => expect(press("Run install-new-machines later")).toHaveFocus());
    await expect(sent("POST", "/api/policy/rules/reorder")).toHaveLength(1);
    await expect(names(canvas)).toEqual(["install-new-machines", "classify-storage", "reimage-overnight"]);

    press("Run install-new-machines later").click();
    await expect(await screen.findByText("install-new-machines now runs 2 of 3.")).toBeInTheDocument();
    await waitFor(() => expect(names(canvas)).toEqual(["classify-storage", "install-new-machines", "reimage-overnight"]));
    await expect(press("Run install-new-machines later")).toHaveFocus();
    await userEvent.click(press("Run install-new-machines later"));
    await waitFor(() => expect(press("Run install-new-machines earlier")).toHaveFocus());
  },
};

export const ReorderRefused = {
  parameters: { api: { "POST /api/policy/rules/reorder": stale } },
  play: async ({ canvas, userEvent }) => {
    await canvas.findByText("revision 12");
    await userEvent.click(press("Run install-new-machines earlier"));
    // With the live feed down, this is the only thing that says so.
    await userEvent.click(await screen.findByRole("button", { name: "Load their change" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Load their change" })).not.toBeInTheDocument());
    await expect(loads()).toBe(2);
  },
};

export const OnAndOff = {
  parameters: { api: { "POST /api/policy/rules/:name/enabled": ({ params }) => ok(written({ changed: params.name !== "classify-storage" })) } },
  play: async ({ canvas, userEvent }) => {
    const on = await canvas.findByRole("switch", { name: "install-new-machines" });
    await expect(on).toBeChecked();
    await userEvent.click(on);
    await expect(await screen.findByText("install-new-machines is off.")).toBeInTheDocument();
    await waitFor(() => expect(loads()).toBe(2));
    await userEvent.click(canvas.getByRole("switch", { name: "reimage-overnight" }));
    await expect(await screen.findByText("reimage-overnight is on.")).toBeInTheDocument();
    await waitFor(() => expect(loads()).toBe(3));
    await userEvent.click(canvas.getByRole("switch", { name: "classify-storage" }));
    await expect(await screen.findByText("Nothing changed.")).toBeInTheDocument();
  },
};

export const NewRule = {
  play: async ({ canvas, userEvent }) => {
    await canvas.findByText("revision 12");
    await userEvent.click(press("New rule"));
    await userEvent.click(await screen.findByRole("button", { name: /^Catch-all/ }));
    await userEvent.click(press(/Name & order/));
    await userEvent.type(screen.getByLabelText("Name"), "last");
    await waitFor(() => expect(press("Add the rule")).toBeEnabled());
    await userEvent.click(press("Add the rule"));
    await expect(await screen.findByText("Rule last added.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  },
};

/** Refused: the wizard stays, with what was typed, and says what to do. */
export const EditRefused = {
  parameters: { api: { "PUT /api/policy/rules/:name": () => (sent("PUT", "/api/policy/rules/classify-storage").length === 1 ? stale() : ok(written())) } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Edit classify-storage" }));
    await userEvent.click(await screen.findByRole("button", { name: /Name & order/ }));
    await userEvent.type(screen.getByLabelText("Name"), "-2");
    await userEvent.click(press("Save"));
    await userEvent.click(await within(screen.getByRole("dialog")).findByRole("button", { name: "Load their change and keep mine" }));
    await waitFor(() => expect(loads()).toBe(2));
    await expect(screen.getByLabelText("Name")).toHaveValue("classify-storage-2");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Load their change and keep mine" })).not.toBeInTheDocument());
    await userEvent.click(press("Save"));
    await expect(await screen.findByText("Rule classify-storage-2 saved.")).toBeInTheDocument();
  },
};

export const Duplicate = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Duplicate classify-storage" }));
    await expect(await screen.findByRole("dialog", { name: "New rule" })).toBeVisible();
    await userEvent.click(press("Cancel"));
    await userEvent.click(canvas.getByRole("button", { name: "classify-storage" }));
    await expect(await screen.findByRole("dialog", { name: "Rule: classify-storage" })).toBeVisible();
  },
};

export const DeleteRule = {
  parameters: { api: { "DELETE /api/policy/rules/:name": () => (sent("DELETE", "/api/policy/rules/classify-storage").length === 1 ? fail(500, "Not now.") : ok(written())) } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Delete classify-storage" }));
    await expect(await screen.findByRole("alertdialog", { name: "Delete the rule classify-storage?" })).toBeVisible();
    await userEvent.click(press("Cancel"));
    await userEvent.click(canvas.getByRole("button", { name: "Delete classify-storage" }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete rule" }));
    await expect(await screen.findByText("Not now.")).toBeInTheDocument();
    await userEvent.click(press("Delete rule"));
    await expect(await screen.findByText("Rule classify-storage deleted.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  },
};

// --- profiles ---

/** A profile something points at cannot be deleted. The dialog says what does, and offers no button that would be refused. */
export const Profiles = {
  parameters: at("profiles"),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Delete ubuntu-2404" }));
    const dialog = within(await screen.findByRole("alertdialog", { name: "The profile ubuntu-2404 is in use" }));
    await expect(dialog.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["the rule install-new-machines", "the rule reimage-overnight", "the menu menu"]);
    await expect(dialog.queryByRole("button", { name: /^Delete/ })).not.toBeInTheDocument();
    await userEvent.click(dialog.getAllByRole("button", { name: "Close" }).at(-1));

    await userEvent.click(canvas.getByRole("button", { name: "Delete local-disk" }));
    await expect(await screen.findByText("the default profile (see Settings)")).toBeVisible();
    await userEvent.click(screen.getAllByRole("button", { name: "Close" }).at(-1));

    await userEvent.click(canvas.getByRole("button", { name: "Delete rescue" }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete profile" }));
    await expect(await screen.findByText("Profile rescue deleted.")).toBeInTheDocument();
  },
};

export const EditProfile = {
  parameters: { ...at("profiles"), api: { "PUT /api/policy/profiles/:name": () => (sent("PUT", "/api/policy/profiles/rescue").length === 1 ? fail(422, "`rescue` has no script") : ok(written())) } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "rescue" }));
    await userEvent.click(press("Cancel"));
    await userEvent.click(await canvas.findByRole("button", { name: "Edit rescue" }));
    await userEvent.type(await screen.findByLabelText("Label"), "!");
    await waitFor(() => expect(press("Save profile")).toBeEnabled());
    await userEvent.click(press("Save profile"));
    await expect(await screen.findByText("`rescue` has no script")).toBeInTheDocument();
    await userEvent.click(press("Save profile"));
    await expect(await screen.findByText("Profile rescue saved.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await userEvent.click(press("New profile"));
    await expect(await screen.findByRole("dialog", { name: "New profile" })).toBeVisible();
  },
};

/** From inside a rule: the profile is made and chosen, and the rule is as it was. */
export const ProfileFromTheRule = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Edit classify-storage" }));
    await userEvent.click(await screen.findByRole("button", { name: /What happens/ }));
    await userEvent.click(press("New profile…"));
    await userEvent.click(await screen.findByRole("button", { name: /^Boot the local disk/ }));
    await userEvent.type(screen.getByLabelText("Name"), "ubuntu-disk");
    // The news of the page's own change comes back over the feed, and is not somebody else's.
    await waitFor(() => expect(press("Save profile")).toBeEnabled());
    await userEvent.click(press("Save profile"));
    await expect(await screen.findByText("Profile ubuntu-disk saved.")).toBeInTheDocument();
    says("policy", { reloaded: true });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "New profile" })).not.toBeInTheDocument());
    await expect(screen.queryByText(/Somebody else changed the policy/)).not.toBeInTheDocument();
    await expect(screen.getByRole("dialog", { name: "Rule: classify-storage" })).toBeVisible();
  },
};

// --- boot loaders ---

export const Loaders = {
  parameters: {
    ...at("loaders"),
    api: { "PUT /api/policy/bootloaders/:arch": ({ params, body }) => (body.file === "missing.efi" ? fail(422, "missing.efi is not in the boot root") : ok(written({ arch: params.arch }))) },
  },
  play: async ({ canvas, userEvent }) => {
    const bios = await canvas.findByRole("textbox", { name: "Loader for bios" });
    await userEvent.type(bios, "{Enter}");
    await userEvent.clear(bios);
    await userEvent.click(press("Save the loader for bios"));
    await expect(await screen.findByText("Name a file, or remove the loader.")).toBeInTheDocument();
    // Refused: what was typed stays.
    await userEvent.type(bios, "missing.efi{Enter}");
    await expect(await screen.findByText("missing.efi is not in the boot root")).toBeInTheDocument();
    await expect(bios).toHaveValue("missing.efi");
    await userEvent.clear(bios);
    await userEvent.type(bios, "pxelinux.0");
    await userEvent.click(press("Save the loader for bios"));
    await expect(await screen.findByText("Loader for bios saved.")).toBeInTheDocument();
    await waitFor(() => expect(press("Remove the loader for bios")).toBeEnabled());
    await userEvent.click(press("Remove the loader for bios"));
    await expect(await screen.findByText("Loader for bios removed.")).toBeInTheDocument();
    await waitFor(() => expect(canvas.getByLabelText("Architecture to add")).toHaveFocus());
  },
};

export const AddLoader = {
  parameters: { ...at("loaders"), api: { "PUT /api/policy/bootloaders/:arch": () => (requests.filter((r) => r.method === "PUT").length === 1 ? fail(500, "Not now.") : ok(written())) } },
  play: async ({ canvas, userEvent }) => {
    const arch = await canvas.findByLabelText("Architecture to add");
    await userEvent.click(press("+ add"));
    await expect(await screen.findByText("Name an architecture and a file.")).toBeInTheDocument();
    await userEvent.type(arch, "bios");
    await userEvent.type(canvas.getByLabelText("Its file"), "ipxe-arm64.efi{Enter}");
    // It would have replaced the one that is there.
    await expect(await screen.findByText("There is already a loader for bios. Change it in its own row.")).toBeInTheDocument();
    await userEvent.clear(arch);
    await userEvent.type(arch, "arm64-uefi{Enter}");
    await expect(await screen.findByText("Not now.")).toBeInTheDocument();
    await expect(arch).toHaveValue("arm64-uefi");
    await userEvent.click(press("+ add"));
    await expect(await screen.findByText("Loader for arm64-uefi saved.")).toBeInTheDocument();
    await waitFor(() => expect(arch).toHaveValue(""));
    await userEvent.type(canvas.getByLabelText("Its file"), "x");
  },
};

export const RemovingALoaderFailed = {
  parameters: { ...at("loaders"), api: { "PUT /api/policy/bootloaders/:arch": offline } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Remove the loader for bios" }));
    await expect(await screen.findByText(/This server is not answering/)).toBeInTheDocument();
    await expect(canvas.getByRole("textbox", { name: "Loader for bios" })).toBeVisible();
  },
};

// --- settings ---

export const Settings = {
  parameters: { ...at("settings"), api: { "PUT /api/policy/settings": () => (sent("PUT", "/api/policy/settings").length === 1 ? fail(422, "the offset is more than a day") : ok(written())) } },
  play: async ({ canvas, userEvent }) => {
    const save = await canvas.findByRole("button", { name: "Save settings" });
    await expect(save).toBeDisabled();
    await userEvent.selectOptions(canvas.getByLabelText("Default profile"), "");
    await fireEvent.input(canvas.getByLabelText("Timezone offset, minutes from UTC"), { target: { value: "-420" } });
    await userEvent.click(save);
    await expect(await screen.findByText("the offset is more than a day")).toBeInTheDocument();
    await expect(canvas.getByLabelText("Timezone offset, minutes from UTC")).toHaveValue(-420);
    await waitFor(() => expect(save).toBeEnabled());
    await userEvent.click(save);
    await expect(await screen.findByText("Settings saved.")).toBeInTheDocument();
    await expect(sent("PUT", "/api/policy/settings").at(-1).body).toEqual({ default_profile: null, timezone_offset_minutes: -420 });
  },
};

/** Somebody else changed the time zone while the default profile was being chosen here. Both changes are kept. */
export const SettingsChangedElsewhere = {
  parameters: {
    ...at("settings"),
    api: { "GET /api/policy": () => ok(policy(loads() === 1 ? { settings: { default_profile: null, timezone_offset_minutes: 0 } } : { settings: { default_profile: null, timezone_offset_minutes: 60 }, revision: 13 })) },
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.selectOptions(await canvas.findByLabelText("Default profile"), "menu");
    says("policy", { reloaded: true });
    says("resync", { missed: 1 });
    await expect(await canvas.findByText(/Somebody else changed the policy/)).toBeVisible();
    await expect(loads()).toBe(1);
    await userEvent.click(press("Load their change"));
    await expect(await canvas.findByText("revision 13")).toBeVisible();
    await expect(canvas.getByLabelText("Timezone offset, minutes from UTC")).toHaveValue(60);
    await expect(canvas.getByLabelText("Default profile")).toHaveValue("menu");
    await userEvent.click(press("Save settings"));
    await waitFor(() => expect(sent("PUT", "/api/policy/settings")[0]?.body).toEqual({ default_profile: "menu", timezone_offset_minutes: 60 }));
  },
};

export const LoadingTheirsFailed = {
  parameters: { ...at("settings"), api: { "GET /api/policy": () => (loads() === 1 ? ok(policy()) : fail(502, "Bad gateway")) } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.selectOptions(await canvas.findByLabelText("Default profile"), "menu");
    says("policy", { reloaded: true });
    await userEvent.click(await canvas.findByRole("button", { name: "Load their change" }));
    await expect(await screen.findByText("Bad gateway")).toBeInTheDocument();
    await expect(press("Load their change")).toBeVisible();
  },
};

/** Work is not lost by a link to another page. */
export const Leaving = {
  parameters: at("settings"),
  render: () => ({ components: { Policy }, setup: () => ({ router: useRouter() }), template: `<button @click="router.push('/devices')">Machines</button><Policy />` }),
  play: async ({ canvas, userEvent }) => {
    await userEvent.selectOptions(await canvas.findByLabelText("Default profile"), "menu");
    await userEvent.click(press("Machines"));
    await expect(await screen.findByRole("alertdialog", { name: "Leave Policy without saving?" })).toBeVisible();
  },
};

// --- the tester ---

export const Test = {
  parameters: { ...at("test"), api: { "POST /api/rules/test": () => ok(decision({ removed_tags: ["lab"], vars: { role: "storage" } })) } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await canvas.findByLabelText("Hostname"), "lab-01{Enter}");
    await expect(await canvas.findByText("firmware would be handed ipxe.efi")).toBeVisible();
    await expect(sent("POST", "/api/rules/test")[0].body).toEqual({ mac: "02:00:00:11:22:33", arch: "x64-uefi", stage: "ipxe", hostname: "lab-01" });
    await expect(canvas.getByText("+provisioned")).toBeVisible();
    await expect(canvas.getByText("role=storage")).toBeVisible();
    await userEvent.click(canvas.getByText("the script"));
    await expect(canvas.getByText(/#!ipxe/)).toBeVisible();
    // The answer was about the machine that was described then.
    await userEvent.selectOptions(canvas.getByLabelText("Stage"), "firmware");
    await waitFor(() => expect(canvas.queryByText("firmware would be handed ipxe.efi")).not.toBeInTheDocument());
  },
};

export const TestNothing = {
  parameters: { ...at("test"), api: { "POST /api/rules/test": () => ok(decision({ profile: null, source: "none", tags: [] }, { firmware: null, script: null, trace: [] })) } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "What would it boot?" }));
    await expect(await canvas.findByText("nothing")).toBeVisible();
    await expect(canvas.queryByText("the script")).not.toBeInTheDocument();
  },
};

/** The reason is beside the button that was pressed, and goes when the address is put right. */
export const TestFailed = {
  parameters: { ...at("test"), api: { "POST /api/rules/test": () => fail(400, "`02:00` is not a hardware address") } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "What would it boot?" }));
    await expect(await canvas.findByText("`02:00` is not a hardware address")).toBeVisible();
    await userEvent.type(canvas.getByLabelText("Address"), "0");
    await expect(canvas.queryByRole("alert")).not.toBeInTheDocument();
  },
};

/** The machine is changed while the answer about the old one is on its way. */
export const SlowTest = {
  parameters: {
    ...at("test"),
    api: {
      "POST /api/rules/test": async () => {
        await new Promise((done) => setTimeout(done, 300));
        return ok(decision());
      },
    },
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "What would it boot?" }));
    await expect(canvas.getByRole("button", { name: "Asking…" })).toBeDisabled();
    await userEvent.type(canvas.getByLabelText("Product"), "R");
    await expect(press("What would it boot?")).toBeEnabled();
    await new Promise((done) => setTimeout(done, 400));
    await expect(canvas.queryByText("from the rule")).not.toBeInTheDocument();
  },
};

// --- history ---

export const History = {
  parameters: at("history"),
  play: async ({ canvas, userEvent }) => {
    await expect(await canvas.findByText("running now")).toBeVisible();
    await expect(canvas.getByText("1 rule · 1 profile")).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Restore revision 12" })).not.toBeInTheDocument();

    await userEvent.click(press("View revision 11"));
    await expect(await screen.findByRole("dialog", { name: "Revision 11" })).toBeVisible();
    await expect(screen.getByLabelText("The whole policy at this revision")).toHaveTextContent('"rules": []');
    await userEvent.click(press("Close"));

    await userEvent.click(press("Restore revision 11"));
    const dialog = await screen.findByRole("alertdialog", { name: "Restore revision 11?" });
    await expect(dialog).toHaveTextContent("everything on their disks is erased");
    await userEvent.click(press("Restore"));
    await expect(await screen.findByText("Revision 11 restored.")).toBeInTheDocument();
    await waitFor(() => expect(sent("GET", "/api/policy/revisions").length).toBeGreaterThan(1));
  },
};

export const NoHistory = {
  parameters: { ...at("history"), api: { "GET /api/policy/revisions": () => ok({ current: null, data: [] }) } },
  play: async ({ canvas }) => void (await canvas.findByText("No changes yet.")),
};

export const HistoryLoading = {
  parameters: { ...at("history"), api: { "GET /api/policy/revisions": never } },
  play: async ({ canvas }) => void (await canvas.findByText("Loading…", { selector: "section *" })),
};

export const HistoryFailed = {
  parameters: { ...at("history"), api: { "GET /api/policy/revisions": () => (sent("GET", "/api/policy/revisions").length === 1 ? fail(500, "Not now.") : ok(revisions())), "GET /api/policy/revisions/:id": () => fail(404, "there is no revision 11") } },
  play: async ({ canvas, userEvent }) => {
    await expect(await canvas.findByText("Could not load the history.")).toBeVisible();
    await userEvent.click(press("Try again"));
    await userEvent.click(await canvas.findByRole("button", { name: "View revision 11" }));
    await expect(await screen.findByText("there is no revision 11")).toBeInTheDocument();
  },
};

// --- somebody else ---

/** With nothing half done here, their change is simply loaded. */
export const Live = {
  play: async ({ canvas }) => {
    await canvas.findByText("revision 12");
    says("policy", { reloaded: true });
    await waitFor(() => expect(loads()).toBe(2));
    says("resync", { missed: 1 });
    await waitFor(() => expect(loads()).toBe(3));
    session.lastWrite = Date.now();
    says("policy", { reloaded: true });
    await expect(loads()).toBe(3);
  },
};

/** An edit begun while their change is on its way is not moved onto it unseen. */
export const EditingWhileItLoads = {
  parameters: {
    api: {
      "GET /api/policy": async () => {
        const first = loads() === 1;
        await new Promise((done) => setTimeout(done, first ? 0 : 400));
        return ok(policy({ revision: first ? 12 : 13 }));
      },
    },
  },
  play: async ({ canvas }) => {
    await canvas.findByText("revision 12");
    says("policy", { reloaded: true });
    await waitFor(() => expect(loads()).toBe(2));
    press("Edit classify-storage").click();
    await expect(await screen.findByRole("button", { name: "Load their change and keep mine" })).toBeVisible();
    await expect(session.policyRevision).toBe(12);
  },
};

/** A newer load overtakes an older one, whichever way that one ends. */
export const SlowLoads = {
  parameters: {
    api: {
      "GET /api/policy": async () => {
        const turn = loads();
        await new Promise((done) => setTimeout(done, turn < 3 ? 300 : 0));
        return turn === 1 ? fail(500, "Too late.") : ok(policy({ revision: turn }));
      },
    },
  },
  play: async ({ canvas }) => {
    await waitFor(() => expect(loads()).toBe(1));
    says("resync", { missed: 1 });
    await waitFor(() => expect(loads()).toBe(2));
    says("resync", { missed: 1 });
    await expect(await canvas.findByText("revision 3")).toBeVisible();
    await new Promise((done) => setTimeout(done, 400));
    await expect(canvas.getByText("revision 3")).toBeVisible();
  },
};

/** The server goes away while the page is open: what is known stays on it. */
export const ServerGoneMeanwhile = {
  parameters: { api: { "GET /api/policy": () => (loads() === 1 ? ok(policy()) : fail(502, "Bad gateway")) } },
  play: async ({ canvas }) => {
    await canvas.findByText("revision 12");
    says("resync", { missed: 1 });
    await waitFor(() => expect(loads()).toBe(2));
    await expect(canvas.queryByRole("alert")).not.toBeInTheDocument();
  },
};

export const Phone = {
  globals: { viewport: { value: "phone320" } },
  parameters: { api: { "GET /api/policy": () => ok(policy({ rules: [rule({ name: "a-rule-with-a-very-long-name-".repeat(4), description: "Why it is here. ".repeat(12) }), ...rules()] })) } },
  play: async ({ canvas }) => void (await canvas.findByText("revision 12")),
};

export const PhoneProfiles = { ...Phone, parameters: at("profiles") };
export const PhoneLoaders = { ...Phone, parameters: at("loaders") };
export const PhoneHistory = { ...Phone, parameters: at("history") };
