import { expect, screen, waitFor, within } from "storybook/test";
import { fail, ok, requests } from "../../.storybook/kit/mockApi.js";
import { sockets } from "../../.storybook/kit/mockSocket.js";
import App from "./App.vue";
import { session } from "./lib/api.js";
import { live, restartLive } from "./lib/live.js";
import { toasts } from "./lib/toast.js";
import * as server from "./test/fixtures/api.js";

/** The whole interface: the header, the token form, the notices, and the page the address names. */
export default {
  title: "App/App",
  component: App,
  parameters: { pages: true, docs: { story: { height: "48rem" } } },
};

const refused = () => ({ status: 401, body: { error: "That token is not this server's token." } });
const closed = () => ({ status: 503, body: { error: "The management API is closed: PXE_API_TOKEN is not set." } });
/** Everything the overview asks for, answered the same way. */
const all = (answer) => ({ "GET /api/status": answer, "GET /api/hosts": answer, "GET /api/events": answer });
const feed = () => sockets.at(-1);
const says = (type, data) => feed().receive({ type, data });

export const Default = {
  play: async ({ canvas, userEvent }) => {
    await expect(await canvas.findByText("healthy")).toBeVisible();
    await expect(canvas.getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
    await expect(document.title).toBe("Overview · kindling");

    // A page that was asked for takes the keyboard, at its heading.
    await userEvent.click(canvas.getByRole("link", { name: "Machines" }));
    await waitFor(() => expect(canvas.getByRole("heading", { level: 1, name: "Machines" })).toHaveFocus());
    await expect(canvas.getByRole("link", { name: "Machines" })).toHaveAttribute("aria-current", "page");
    await expect(document.title).toBe("Machines · kindling");
    await userEvent.click(await canvas.findByRole("link", { name: "02:00:00:11:22:01" }));
    await waitFor(() => expect(document.title).toBe("02:00:00:11:22:01 · Machines · kindling"));
    await canvas.findByText("What it would boot right now");
  },
};

/** The first Tab offers a way past the header. */
export const SkipLink = {
  play: async ({ canvas, userEvent }) => {
    await canvas.findByText("healthy");
    canvas.getByRole("link", { name: "Skip to the page" }).focus();
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByRole("heading", { level: 1 })).toHaveFocus();
  },
};

/** No token yet: one place to type it, and then everything is asked for again. */
export const NeedsToken = {
  parameters: {
    session: { token: "" },
    api: {
      "GET /api/status": ({ headers }) => (headers.get("x-pxe-token") === "example-token" ? ok(server.status()) : refused()),
    },
  },
  play: async ({ canvas, userEvent }) => {
    const box = await canvas.findByLabelText("This interface needs the server's API token.");
    await expect(canvas.getByRole("status")).toHaveTextContent("no token");
    await userEvent.type(box, "   {Enter}");
    await expect(session.token).toBe("");
    await userEvent.clear(box);
    await userEvent.type(box, "example-token");
    await userEvent.click(canvas.getByRole("button", { name: "Use it" }));
    await expect(await canvas.findByText("healthy")).toBeVisible();
    await expect(box).not.toBeInTheDocument();
    await expect(localStorage.getItem("kindling.token")).toBe("example-token");
  },
};

/** The wrong one says that it is wrong, not only that one is needed. */
export const WrongToken = {
  parameters: { api: all(refused) },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText("That token is not this server's token.", { selector: "label b" })).toBeVisible();
  },
};

/** The server has none, so there is nothing to type here. */
export const NoTokenConfigured = {
  parameters: { api: all(closed) },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText("No API token is configured on this server")).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Use it" })).not.toBeInTheDocument();
  },
};

/** Changes made elsewhere are said once, on whatever page is open. */
export const Announcements = {
  play: async ({ canvas }) => {
    await canvas.findByText("healthy");
    says("policy", { reloaded: true, rules: 1, profiles: 4, loaded_at: server.ago(0), error: null });
    await expect(await screen.findByText("Policy reloaded: 1 rule, 4 profiles.")).toBeVisible();
    says("config", { changed: ["PXE_SERVER_IP", "PXE_TFTP_PORT"] });
    await expect(await screen.findByText("PXE_SERVER_IP, PXE_TFTP_PORT")).toBeVisible();
    says("config", {});
    says("policy", { reloaded: false, rules: 1, profiles: 4, loaded_at: null, error: "rule `one`: `ubuntu` is not a profile" });
    await expect(await screen.findByRole("alert")).toHaveTextContent("The previous policy is still running.");
  },
};

/** The page that made a change has said so already. A change that did not load is said all the same. */
export const OwnChanges = {
  play: async ({ canvas }) => {
    await canvas.findByText("healthy");
    session.lastWrite = Date.now();
    says("policy", { reloaded: true, rules: 3, profiles: 4 });
    says("config", { changed: ["PXE_SERVER_IP"] });
    await expect(toasts).toHaveLength(0);
    says("policy", { reloaded: false, error: "it does not load" });
    await expect(toasts).toHaveLength(1);
  },
};

/** The feed is gone: said in the header, because a page that has stopped looks like a quiet network. */
export const Reconnecting = {
  play: async ({ canvas }) => {
    await canvas.findByText("healthy");
    says("hello", { at: server.ago(0) });
    await expect(live.state).toBe("live");
    feed().drop();
    await expect(await canvas.findByText("reconnecting")).toBeVisible();
    restartLive();
    await waitFor(() => expect(feed().sent).toEqual(["auth example-token"]));
    says("hello", { at: server.ago(0) });
    await waitFor(() => expect(canvas.getByRole("status")).toHaveTextContent("live"));
    await waitFor(() => expect(requests.filter((r) => r.path === "/api/status").length).toBeGreaterThan(1));
  },
};

export const ServerGone = {
  parameters: { api: all(() => fail(500, "")), session: { server: "" } },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText("Could not load the state of this server.")).toBeVisible();
  },
};

export const Phone = {
  globals: { viewport: { value: "phone320" } },
  play: async ({ canvas }) => {
    await canvas.findByText("healthy");
    await expect(within(canvas.getByRole("navigation", { name: "Main" })).getAllByRole("link")).toHaveLength(5);
  },
};
