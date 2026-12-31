import { useRouter } from "vue-router";
import { expect, fireEvent, screen, waitFor } from "storybook/test";
import { fail, never, offline, ok, requests } from "../../../.storybook/kit/mockApi.js";
import { sockets } from "../../../.storybook/kit/mockSocket.js";
import { config } from "../test/fixtures/api.js";
import Config from "./Config.vue";

export default { title: "Pages/Configuration", component: Config, parameters: { route: "/config", docs: { story: { height: "56rem" } } } };

const says = (type, data) => sockets.at(-1).receive({ type, data });
const sent = (method, path = "/api/config") => requests.filter((r) => r.method === method && r.path === path);
const button = (name) => screen.getByRole("button", { name });
const source = { route: "/config?tab=source" };

export const Default = {
  play: async ({ canvas, userEvent }) => {
    const address = await canvas.findByLabelText("Server address");
    await expect(address).toHaveAccessibleDescription(/what goes wrong when it is wrong/);
    await userEvent.clear(address);
    await userEvent.selectOptions(canvas.getByLabelText("Answer DHCP"), "false");
    await userEvent.selectOptions(canvas.getByLabelText("Log format"), "json");
    await userEvent.type(canvas.getByLabelText("TFTP port"), "6969");
    await expect(canvas.getByText("4 unsaved changes")).toBeVisible();
    await userEvent.click(button("Save"));
    await expect(await screen.findByText("4 settings written.")).toBeInTheDocument();
    await expect(sent("PATCH")[0].body.changes).toEqual({ PXE_SERVER_IP: null, PXE_DHCP_ENABLED: "false", LOG_FORMAT: "json", PXE_TFTP_PORT: "6969" });
    await waitFor(() => expect(canvas.queryByText(/unsaved change/)).not.toBeInTheDocument());
  },
};

/** An emptied box is not an instruction to delete the token: it is what the box held before. */
export const Secrets = {
  play: async ({ canvas, userEvent }) => {
    const token = await canvas.findByLabelText("API token");
    await expect(token).toHaveValue("");
    await expect(token).toHaveAccessibleDescription(/Type a new value to replace it, or leave this empty to keep it/);
    await userEvent.type(token, "n");
    await expect(canvas.getByText("1 unsaved change")).toBeVisible();
    await userEvent.type(token, "{Backspace}");
    await expect(canvas.queryByText(/unsaved change/)).not.toBeInTheDocument();
    await userEvent.type(canvas.getByLabelText("Application key"), "made-up");
    await userEvent.click(button("Discard"));
    await expect(canvas.getByLabelText("Application key")).toHaveValue("");
  },
};

/** Refused: what was typed stays. */
export const SaveRefused = {
  parameters: { api: { "PATCH /api/config": () => fail(422, "`x` is not an address") } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await canvas.findByLabelText("Server address"), "x");
    await userEvent.click(button("Save"));
    await expect(await screen.findByText("`x` is not an address")).toBeInTheDocument();
    await expect(canvas.getByLabelText("Server address")).toHaveValue("192.0.2.10x");
    await waitFor(() => expect(button("Save")).toBeEnabled());
  },
};

export const Saving = {
  parameters: { api: { "PATCH /api/config": never } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await canvas.findByLabelText("Server address"), "1");
    await userEvent.click(button("Save"));
    await expect(await canvas.findByRole("button", { name: "Saving…" })).toBeDisabled();
    // Its own news, on the way back.
    says("config", { changed: ["PXE_SERVER_IP"] });
    await expect(canvas.queryByRole("alert")).not.toBeInTheDocument();
  },
};

/** The file itself, checked while it is typed. */
export const Source = {
  parameters: source,
  play: async ({ canvas, userEvent }) => {
    const editor = await canvas.findByRole("textbox", { name: "The configuration file" });
    await expect(button("Save")).toBeDisabled();
    await userEvent.type(editor, "# note");
    await expect(canvas.getByText("Checking…")).toBeVisible();
    await expect(button("Save")).toBeDisabled();
    await expect(await canvas.findByText("✓ This would load.")).toBeVisible();
    await userEvent.click(button("Save"));
    await expect(await screen.findByText("Written.")).toBeInTheDocument();
    await expect(sent("PUT")[0].body.text).toMatch(/# note$/);

    await userEvent.type(editor, "x");
    await userEvent.click(button("Discard"));
    await expect(canvas.queryByText("Checking…")).not.toBeInTheDocument();
    await expect(editor.value).not.toMatch(/x$/);
  },
};

export const SourceProblems = {
  parameters: { ...source, api: { "POST /api/config/validate": () => ok({ ok: false, problems: ["TOML parse error at line 7, column 1: expected `=`"] }) } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await canvas.findByRole("textbox"), "oops");
    await expect(await canvas.findByText(/expected `=`/)).toBeVisible();
    await expect(button("Save")).toBeDisabled();
  },
};

export const SourceCheckFailed = {
  parameters: { ...source, api: { "POST /api/config/validate": offline } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await canvas.findByRole("textbox"), "x");
    await expect(await canvas.findByText(/This server is not answering/)).toBeVisible();
  },
};

/** A slow answer about older text does not turn Save on for newer text. */
export const SlowCheck = {
  parameters: {
    ...source,
    api: {
      "POST /api/config/validate": async ({ body }) => {
        if (!body.text.endsWith("1")) return ok({ ok: false, problems: ["Newer."] });
        await new Promise((done) => setTimeout(done, 800));
        return ok({ ok: true });
      },
    },
  },
  play: async ({ canvas, userEvent }) => {
    const editor = await canvas.findByRole("textbox");
    await userEvent.type(editor, "1");
    await waitFor(() => expect(sent("POST", "/api/config/validate")).toHaveLength(1));
    await userEvent.type(editor, "2");
    await expect(await canvas.findByText("Newer.")).toBeVisible();
    await new Promise((done) => setTimeout(done, 700));
    await expect(button("Save")).toBeDisabled();
  },
};

export const SourceRefused = {
  parameters: { ...source, api: { "PUT /api/config": () => fail(500, "Permission denied (os error 13)") } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await canvas.findByRole("textbox"), "#");
    await canvas.findByText("✓ This would load.");
    await userEvent.click(button("Save"));
    await expect(await screen.findByText("Permission denied (os error 13)")).toBeInTheDocument();
    await expect(canvas.getByRole("textbox").value).toMatch(/#$/);
  },
};

/** Both tabs show one file, so saving one would lose what is typed in the other. It says so instead. */
export const BothTabsChanged = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await canvas.findByLabelText("Server address"), "1");
    await userEvent.click(canvas.getByRole("link", { name: "Source" }));
    await expect(canvas.getByRole("link", { name: "Source" })).toHaveAttribute("aria-current", "page");
    await userEvent.type(await canvas.findByRole("textbox"), "#");
    await canvas.findByText("✓ This would load.");
    await expect(canvas.getByText(/The other tab has unsaved changes too/)).toBeVisible();
    await expect(button("Save")).toBeDisabled();
    await userEvent.click(canvas.getByRole("link", { name: "Settings" }));
    await expect(canvas.getByLabelText("Server address")).toHaveValue("192.0.2.101");
    await expect(canvas.getByText(/The other tab has unsaved changes too/)).toBeVisible();
    await expect(button("Save")).toBeDisabled();
  },
};

/** Somebody else saved the file. With nothing typed it is loaded; with something, it is asked. */
export const ChangedElsewhere = {
  parameters: {
    api: { "GET /api/config": () => ok(sent("GET").length < 3 ? config() : config({ path: "/etc/kindling/theirs.toml" })) },
  },
  play: async ({ canvas, userEvent }) => {
    await canvas.findByLabelText("Server address");
    says("config", { changed: [] });
    await waitFor(() => expect(sent("GET")).toHaveLength(2));
    await userEvent.type(canvas.getByLabelText("Server address"), "1");
    says("resync", { missed: 1 });
    says("config", { changed: [] });
    await userEvent.click(await canvas.findByRole("button", { name: "Discard mine and load theirs" }));
    await expect(await canvas.findByText("/etc/kindling/theirs.toml")).toBeVisible();
    await expect(sent("GET")).toHaveLength(3);
    await expect(canvas.getByLabelText("Server address")).toHaveValue("192.0.2.10");
    says("resync", { missed: 1 });
    await waitFor(() => expect(sent("GET")).toHaveLength(4));
  },
};

/** Typing starts while the new file is on its way. It is kept, and somebody is asked. */
export const TypingWhileItLoads = {
  parameters: {
    api: {
      "GET /api/config": async () => {
        await new Promise((done) => setTimeout(done, sent("GET").length === 1 ? 0 : 300));
        return ok(config());
      },
    },
  },
  play: async ({ canvas }) => {
    const address = await canvas.findByLabelText("Server address");
    says("config", { changed: [] });
    await waitFor(() => expect(sent("GET")).toHaveLength(2));
    await fireEvent.input(address, { target: { value: "192.0.2.99" } });
    await expect(await canvas.findByRole("button", { name: "Discard mine and load theirs" })).toBeVisible();
    await expect(address).toHaveValue("192.0.2.99");
  },
};

export const Loading = { parameters: { api: { "GET /api/config": never } } };

export const Failed = {
  parameters: { api: { "GET /api/config": () => (sent("GET").length === 1 ? fail(500, "Permission denied (os error 13)") : ok(config({ exists: false }))) } },
  play: async ({ canvas, userEvent }) => {
    await expect(await canvas.findByText("Could not load the configuration.")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(await canvas.findByText(/which does not exist yet/)).toBeVisible();
  },
};

/** A newer load overtakes an older one, whichever way that one ends. */
export const SlowLoads = {
  parameters: {
    api: {
      "GET /api/config": async () => {
        const turn = sent("GET").length;
        await new Promise((done) => setTimeout(done, turn < 3 ? 300 : 0));
        return turn === 1 ? fail(500, "Too late.") : ok(config({ path: `/etc/kindling/${turn}.toml` }));
      },
    },
  },
  play: async ({ canvas }) => {
    await waitFor(() => expect(sent("GET")).toHaveLength(1));
    says("resync", { missed: 1 });
    await waitFor(() => expect(sent("GET")).toHaveLength(2));
    says("resync", { missed: 1 });
    await expect(await canvas.findByText("/etc/kindling/3.toml")).toBeVisible();
    await new Promise((done) => setTimeout(done, 400));
    await expect(canvas.getByText("/etc/kindling/3.toml")).toBeVisible();
  },
};

/** The server goes away while the page is open: what is known stays on it. */
export const ServerGoneMeanwhile = {
  parameters: { api: { "GET /api/config": () => (sent("GET").length === 1 ? ok(config()) : fail(502, "Bad gateway")) } },
  play: async ({ canvas }) => {
    await canvas.findByLabelText("Server address");
    says("resync", { missed: 1 });
    await waitFor(() => expect(sent("GET")).toHaveLength(2));
    await expect(canvas.queryByRole("alert")).not.toBeInTheDocument();
  },
};

/** A link away from unsaved work asks first. */
export const Leaving = {
  render: () => ({ components: { Config }, setup: () => ({ router: useRouter() }), template: `<button @click="router.push('/devices')">Machines</button><Config />` }),
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await canvas.findByLabelText("Server address"), "1");
    await userEvent.click(canvas.getByRole("button", { name: "Machines" }));
    await expect(await screen.findByRole("alertdialog", { name: "Leave Configuration without saving?" })).toBeVisible();
  },
};

export const Phone = {
  globals: { viewport: { value: "phone320" } },
  parameters: { api: { "GET /api/config": () => ok(config({ path: `/srv/${"a-long-directory/".repeat(5)}kindling.toml` })) } },
  play: async ({ canvas }) => void (await canvas.findByLabelText("Server address")),
};
