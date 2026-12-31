import { useRouter } from "vue-router";
import { expect, screen, waitFor } from "storybook/test";
import LeaveGuard from "./LeaveGuard.vue";

export default {
  title: "Parts/LeaveGuard",
  component: LeaveGuard,
  args: { unsaved: true, page: "Configuration" },
  render: (args) => ({
    components: { LeaveGuard },
    setup: () => ({ args, router: useRouter() }),
    template: `
      <h1>Configuration</h1>
      <p>You are at {{ router.currentRoute.value.path }}</p>
      <button @click="router.push('/devices')">Machines</button>
      <button class="ml-4" @click="router.push({ query: { tab: 'source' } })">Source</button>
      <LeaveGuard v-bind="args" />`,
  }),
};

export const Default = {
  play: async ({ canvas, userEvent }) => {
    // Another tab of the same page loses nothing.
    await userEvent.click(canvas.getByRole("button", { name: "Source" }));
    await expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    await userEvent.click(canvas.getByRole("button", { name: "Machines" }));
    await expect(await screen.findByRole("alertdialog", { name: "Leave Configuration without saving?" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await expect(canvas.getByText("You are at /")).toBeVisible();

    await userEvent.click(canvas.getByRole("button", { name: "Machines" }));
    await userEvent.click(await screen.findByRole("button", { name: "Leave and lose the changes" }));
    await waitFor(() => expect(canvas.getByText("You are at /devices")).toBeVisible());
  },
};

/** Back, pressed again while the question is up: the first one is answered "no" and there is one question. */
export const AskedTwice = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Machines" }));
    await screen.findByRole("alertdialog");
    canvas.getByText("Machines").click();
    await waitFor(() => expect(screen.getAllByRole("alertdialog")).toHaveLength(1));
    await expect(canvas.getByText("You are at /")).toBeInTheDocument();
  },
};

/** The browser asks for itself when the tab is closed or reloaded. */
export const ClosingTheTab = {
  play: async () => {
    const closing = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(closing);
    await expect(closing.defaultPrevented).toBe(true);
  },
};

export const NothingUnsaved = {
  args: { unsaved: false },
  play: async ({ canvas, userEvent }) => {
    const closing = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(closing);
    await expect(closing.defaultPrevented).toBe(false);
    await userEvent.click(canvas.getByRole("button", { name: "Machines" }));
    await waitFor(() => expect(canvas.getByText("You are at /devices")).toBeVisible());
  },
};
