import { expect, fn, screen } from "storybook/test";
import ConfirmDialog from "./ConfirmDialog.vue";

export default {
  title: "Parts/ConfirmDialog",
  component: ConfirmDialog,
  args: {
    title: "Restore revision 11?",
    action: "Restore",
    onClose: fn(),
    onConfirm: fn(),
    default: "The whole policy goes back to how it was. The version running now stays in the history.",
  },
};

/** Cancel has the keyboard, so a stray Enter changes nothing. */
export const Default = {
  play: async ({ args, userEvent }) => {
    await expect(screen.getByRole("alertdialog", { name: "Restore revision 11?" })).toBeVisible();
    await expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onClose).toHaveBeenCalledOnce();
    await expect(args.onConfirm).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Restore" }));
    await expect(args.onConfirm).toHaveBeenCalledOnce();
  },
};

/** Something is lost: the button is red and says what it does. */
export const Danger = {
  args: { title: "Forget 02:00:00:11:22:33?", action: "Forget it", danger: true, default: "This cannot be undone." },
  play: async ({ args, userEvent }) => {
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    await expect(args.onClose).toHaveBeenCalledOnce();
    await expect(args.onConfirm).not.toHaveBeenCalled();
  },
};

/** Pressed once is enough. */
export const Busy = {
  args: { ...Danger.args, busy: true },
  play: async () => {
    await expect(screen.getByRole("button", { name: "Working…" })).toBeDisabled();
  },
};

/** There is nothing to agree to, only something to read. */
export const NothingToConfirm = {
  args: { title: "The profile rescue is in use", action: "", default: "Change the rules that point at it first." },
  play: async ({ args, userEvent }) => {
    const close = screen.getAllByRole("button", { name: "Close" }).at(-1);
    await expect(close).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onClose).toHaveBeenCalledOnce();
  },
};
