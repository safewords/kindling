import { expect, fn, screen, waitFor } from "storybook/test";
import { ok, offline, requests } from "../../../.storybook/kit/mockApi.js";
import { profiles } from "../test/fixtures/api.js";
import ProfileWizard from "./ProfileWizard.vue";

const byName = (name) => profiles().find((p) => p.name === name);

export default {
  title: "Policy/ProfileWizard",
  component: ProfileWizard,
  args: { profile: null, profiles: profiles(), onSave: fn(), onClose: fn(), onReload: fn() },
};

const lastRender = () => requests.filter((r) => r.path === "/api/policy/profiles/render").at(-1)?.body;
const save = () => screen.getByRole("button", { name: "Save profile" });
const enabled = (button) => waitFor(() => expect(button()).toBeEnabled());

/** The kind first, then only the fields that kind has. */
export const New = {
  play: async ({ userEvent, args }) => {
    await userEvent.click(await screen.findByRole("button", { name: /^Kernel and initrd/ }));
    const name = screen.getByLabelText("Name");
    await waitFor(() => expect(name).toHaveFocus());
    await expect(save()).toBeDisabled();
    await waitFor(() => expect(screen.getByText("Give the profile a name to save it.")).toBeVisible());
    await waitFor(() => expect(lastRender()?.name).toBe("preview"));

    // It goes into a URL, and one that is taken would be replaced without a word.
    await userEvent.type(name, "ubuntu 24");
    await expect(name).toHaveAccessibleDescription(/^Letters, digits/);
    await userEvent.clear(name);
    await userEvent.type(name, "rescue");
    await expect(name).toHaveAccessibleDescription("There is already a profile called rescue. Pick another name.");
    await expect(save()).toBeDisabled();
    await userEvent.type(name, "-2");

    await userEvent.type(screen.getByLabelText("Label"), "Rescue, the second");
    await userEvent.type(screen.getByLabelText("Description"), "Changes nothing on the disk.");
    await userEvent.type(screen.getByLabelText("Kernel"), "{{{{boot}}/vmlinuz");
    await userEvent.click(screen.getByRole("button", { name: "+ initrd" }));
    await userEvent.type(screen.getByLabelText("Initrd 1"), "initrd.img");
    await userEvent.click(screen.getByRole("button", { name: "+ initrd" }));
    await userEvent.click(screen.getByRole("button", { name: "Remove initrd 2" }));
    await userEvent.click(screen.getByRole("button", { name: "mac" }));
    await userEvent.type(screen.getByLabelText("Kernel command line"), " quiet");
    await userEvent.type(screen.getByLabelText(/^For which machine/), "02:00:00:11:22:33");

    await waitFor(() => expect(lastRender()?.mac).toBe("02:00:00:11:22:33"));
    await enabled(save);
    await userEvent.click(save());
    await expect(args.onSave).toHaveBeenCalledWith({
      name: "rescue-2",
      body: {
        kind: "kernel",
        label: "Rescue, the second",
        description: "Changes nothing on the disk.",
        kernel: "{{boot}}/vmlinuz",
        initrd: ["initrd.img"],
        cmdline: "{{mac}} quiet",
      },
    });
  },
};

/** Choosing a kind and changing your mind is not work, so closing asks nothing. */
export const ChangeOfMind = {
  play: async ({ userEvent, args }) => {
    await userEvent.click(await screen.findByRole("button", { name: /^iPXE script/ }));
    await userEvent.click(screen.getByRole("button", { name: "change kind" }));
    await userEvent.click(screen.getByRole("button", { name: /^Menu/ }));
    await expect(screen.getByLabelText("Timeout (seconds)")).toHaveValue(30);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await expect(args.onClose).toHaveBeenCalledOnce();
  },
};

/** Real work is asked about, and a change of kind does not make it forgotten. */
export const UnsavedWork = {
  play: async ({ userEvent, args }) => {
    await userEvent.click(await screen.findByRole("button", { name: /^iPXE script/ }));
    await userEvent.type(screen.getByLabelText("iPXE script"), "echo two");
    await userEvent.click(screen.getByRole("button", { name: "var.<name>" }));
    await expect(screen.getByLabelText("iPXE script").value).toMatch(/echo two\{\{var\.role\}\}$/);
    await userEvent.click(screen.getByRole("button", { name: "change kind" }));
    await userEvent.click(screen.getByRole("button", { name: /^iPXE script/ }));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await expect(screen.getByText(/Close without saving\?/)).toBeVisible();
    await expect(args.onClose).not.toHaveBeenCalled();
  },
};

export const EditKernel = {
  args: { profile: byName("ubuntu-2404") },
  play: async ({ userEvent, args }) => {
    await expect(screen.getByLabelText("Kernel")).toHaveValue("{{boot}}/images/ubuntu/vmlinuz");
    await userEvent.type(screen.getByLabelText("Name"), "-lts");
    await expect(screen.getByLabelText("Name")).toHaveAccessibleDescription(/^Renaming updates every rule/);
    await enabled(save);
    await userEvent.click(save());
    await expect(args.onSave.mock.lastCall[0]).toMatchObject({ name: "ubuntu-2404", body: { rename_to: "ubuntu-2404-lts" } });
  },
};

/** An entry taken off the menu cannot stay its default. */
export const EditMenu = {
  args: { profile: byName("menu") },
  play: async ({ userEvent, args }) => {
    await expect(screen.getByLabelText("Default")).toHaveValue("local-disk");
    await userEvent.selectOptions(screen.getByLabelText("Default"), "ubuntu-2404");
    await userEvent.selectOptions(screen.getByLabelText("Default"), "local-disk");
    await userEvent.click(screen.getByRole("button", { name: "+ entry" }));
    await userEvent.selectOptions(screen.getByLabelText("Entry 3: profile"), "rescue");
    await userEvent.type(screen.getByLabelText("Entry 3: label"), "Rescue");
    await userEvent.type(screen.getByLabelText("Entry 3: shortcut key"), "r");
    await userEvent.click(screen.getByRole("button", { name: "Remove entry 1" }));
    await userEvent.clear(screen.getByLabelText("Timeout (seconds)"));
    await enabled(save);
    await userEvent.click(save());
    await expect(args.onSave.mock.lastCall[0].body).toEqual({
      kind: "menu",
      label: "Choose at the machine",
      entries: [{ profile: "ubuntu-2404" }, { profile: "rescue", label: "Rescue", key: "r" }],
    });
  },
};

export const EditScript = {
  args: { profile: byName("rescue") },
  play: async ({ userEvent, args }) => {
    await userEvent.click(screen.getByText(/different stage-one loader/));
    await userEvent.selectOptions(screen.getByLabelText("Architecture"), "bios");
    await userEvent.click(screen.getByRole("button", { name: "+ loader" }));
    // Adding one that is there keeps what it says.
    await expect(screen.getByLabelText("Loader for bios")).toHaveValue("pxelinux.0");
    await userEvent.click(screen.getByRole("button", { name: "+ loader" }));
    await userEvent.type(screen.getByLabelText("Loader for default"), "ipxe.efi");
    await userEvent.click(screen.getByRole("button", { name: "Remove the loader for bios" }));
    await enabled(save);
    await userEvent.click(save());
    await expect(args.onSave.mock.lastCall[0].body.bootfile).toEqual({ default: "ipxe.efi" });
  },
};

/** Nothing to fill in but a name. */
export const EditLocal = { args: { profile: byName("local-disk") } };

/** A script that would not work is said before it is saved. */
export const Problems = {
  args: { profile: byName("rescue") },
  parameters: { api: { "POST /api/policy/profiles/render": () => ok({ ok: false, script: "", problems: ["`{{sever}}` is not a placeholder"], mac: "" }) } },
  play: async () => {
    await expect(await screen.findByText("`{{sever}}` is not a placeholder")).toBeVisible();
    await expect(save()).toBeDisabled();
  },
};

export const PreviewFailed = {
  args: { profile: byName("rescue") },
  parameters: { api: { "POST /api/policy/profiles/render": offline } },
  play: async () => {
    await expect(await screen.findByText(/This server is not answering/)).toBeVisible();
  },
};

/** A slow answer about an older draft does not replace a newer one. */
export const SlowPreview = {
  args: { profile: byName("rescue") },
  parameters: {
    api: {
      "POST /api/policy/profiles/render": async ({ body }) => {
        if (body.name === "rescue") await new Promise((done) => setTimeout(done, 900));
        return ok({ ok: true, script: `about ${body.name}`, problems: [], mac: "" });
      },
    },
  },
  play: async ({ userEvent }) => {
    await waitFor(() => expect(requests.some((r) => r.body?.name === "rescue")).toBe(true));
    await userEvent.type(screen.getByLabelText("Name"), "2");
    const output = screen.getByLabelText("The iPXE it produces");
    await waitFor(() => expect(output).toHaveTextContent("about rescue2"));
    await new Promise((done) => setTimeout(done, 900));
    await expect(output).toHaveTextContent("about rescue2");
  },
};

export const Saving = { args: { profile: byName("rescue"), saving: true }, play: async () => expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled() };

/** Somebody else saved first. */
export const Stale = {
  args: { profile: byName("rescue"), stale: true },
  play: async ({ userEvent, args }) => {
    await userEvent.click(screen.getByRole("button", { name: "Load their change and keep mine" }));
    await expect(args.onReload).toHaveBeenCalledOnce();
  },
};

export const Phone = { args: { profile: byName("menu") }, globals: { viewport: { value: "phone320" } } };
