import { expect, screen, waitFor } from "storybook/test";
import { notify, toasts } from "../lib/toast.js";
import ConfirmDialog from "./ConfirmDialog.vue";
import Toasts from "./Toasts.vue";

/** The shell draws these once, so each story only says something. */
export default {
  title: "Parts/Toasts",
  component: Toasts,
  render: () => ({ template: "<p>The notices are in the corner.</p>" }),
};

export const Default = {
  beforeEach: () => {
    notify.ok("Tagged lab.");
    notify.info("Policy reloaded: 3 rules, 4 profiles.");
    notify.bad("1 of 2 machines changed.", "02:00:00:11:22:02: no machine with that address has been seen");
  },
  play: async ({ userEvent }) => {
    await expect(screen.getByRole("alert")).toHaveTextContent("1 of 2 machines changed.");
    await userEvent.click(screen.getAllByRole("button", { name: "Dismiss" })[0]);
    await waitFor(() => expect(screen.queryByText("Tagged lab.")).not.toBeInTheDocument());
  },
};

/** One being read stays: under the pointer, or with the keyboard in it. */
export const BeingRead = {
  beforeEach: () => {
    notify.ok("Rule install-new-machines saved.");
  },
  play: async ({ userEvent }) => {
    const notice = screen.getByText("Rule install-new-machines saved.");
    await userEvent.hover(notice);
    await userEvent.unhover(notice);
    await userEvent.tab();
    await expect(screen.getByRole("button", { name: "Dismiss" })).toHaveFocus();
    await userEvent.tab();
    await expect(toasts).toHaveLength(1);
  },
};

/** A dialog makes the page behind it dead to the touch, so the notice is shown in the dialog. */
export const OverADialog = {
  render: () => ({ components: { ConfirmDialog }, template: `<ConfirmDialog title="Forget 02:00:00:11:22:33?" action="Forget it" danger>It cannot be undone.</ConfirmDialog>` }),
  play: async ({ userEvent }) => {
    notify.bad("This server is not answering. Is it still running?");
    const notice = await screen.findByRole("alert");
    await expect(screen.getByRole("alertdialog")).toContainElement(notice);
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(notice).not.toBeInTheDocument());
  },
};

export const LongText = {
  beforeEach: () => {
    notify.bad(`\`${"a-profile-with-a-very-long-name-".repeat(6)}\` is not a profile.`, "rule: one\n".repeat(40));
  },
};
