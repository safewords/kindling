import { ref } from "vue";
import { useRouter } from "vue-router";
import { expect, fn, screen, userEvent, waitFor } from "storybook/test";
import { realUser } from "../../../.storybook/kit/user.js";
import Modal from "./Modal.vue";

/** Opened from a button, as every dialog here is, so there is somewhere for the keyboard to go back to. */
const opened = (args) => ({
  components: { Modal },
  setup() {
    const open = ref(false);
    return { args, open, router: useRouter() };
  },
  template: `
    <h1>The page behind</h1>
    <button @click="open = true">Open it</button>
    <a href="#elsewhere" @click.prevent="router.push('/devices')">Machines</a>
    <Modal v-if="open" v-bind="args" @close="open = false">
      <p class="text-sm">What the dialog is about.</p>
      <button class="mt-2 rounded border border-slate-700 px-2" @click="router.push('/devices')">Follow a link</button>
      <template #actions="{ leave }"><button @click="leave">Cancel</button></template>
    </Modal>`,
});

export default {
  title: "Parts/Modal",
  component: Modal,
  render: opened,
  args: { title: "Boot once", subtitle: "02:00:00:11:22:33", onClose: fn() },
};

/** The keys are real ones: a made-up Escape does not close a `<dialog>`. */
const open = async (canvas) => {
  const user = await realUser();
  await userEvent.click(canvas.getByRole("button", { name: "Open it" }));
  return { user, dialog: await screen.findByRole("dialog") };
};

/** The title has the keyboard, so a screen reader starts by saying what opened. Escape closes it and gives the keyboard back. */
export const Default = {
  play: async ({ canvas, args }) => {
    const { user, dialog } = await open(canvas);
    await expect(dialog).toHaveAccessibleName("Boot once");
    await expect(dialog).toHaveAccessibleDescription("02:00:00:11:22:33");
    await expect(screen.getByRole("heading", { name: "Boot once" })).toHaveFocus();
    await user.keyboard("{Escape}");
    await expect(args.onClose).toHaveBeenCalledOnce();
    await waitFor(() => expect(canvas.getByRole("button", { name: "Open it" })).toHaveFocus());
  },
};

/** With work in it, every way out asks first: Escape, the cross, Cancel, the backdrop. */
export const Unsaved = {
  args: { unsaved: true },
  play: async ({ canvas, args }) => {
    const { user, dialog } = await open(canvas);
    await user.keyboard("{Escape}");
    await expect(screen.getByRole("group", { name: "Close without saving?" })).toBeVisible();
    const keep = screen.getByRole("button", { name: "Keep editing" });
    await waitFor(() => expect(keep).toHaveFocus());

    // Escape again is not a yes.
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.getByRole("heading", { name: "Boot once" })).toHaveFocus());
    await expect(args.onClose).not.toHaveBeenCalled();

    // Cancel goes away while the question is asked, so the title gets the keyboard back.
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await userEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Boot once" })).toHaveFocus());

    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    await userEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
  },
};

/** Going to another page is a way out too, and the page stays until somebody says so. */
export const UnsavedAndLeaving = {
  args: { unsaved: true },
  play: async ({ canvas }) => {
    const { dialog } = await open(canvas);
    await userEvent.click(screen.getByRole("button", { name: "Follow a link" }));
    await expect(await screen.findByText(/Close without saving\?/)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Follow a link" }));
    await expect(screen.getByText(/Close without saving\?/)).toBeVisible();
    await expect(dialog).toBeVisible();
  },
};

/** A press on the backdrop closes it. Selecting text and letting go out there does not. */
export const Backdrop = {
  play: async ({ canvas, args }) => {
    const { dialog } = await open(canvas);
    const press = (on, type) => on.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    press(screen.getByText("What the dialog is about."), "mousedown");
    press(dialog, "click");
    await expect(args.onClose).not.toHaveBeenCalled();
    press(dialog, "mousedown");
    press(dialog, "click");
    await expect(args.onClose).toHaveBeenCalledOnce();
  },
};

/** What opened it is gone when it closes: the row it deleted, usually. The page's heading gets the keyboard. */
export const OpenerGone = {
  play: async ({ canvas }) => {
    const { user } = await open(canvas);
    canvas.getByRole("button", { name: "Open it" }).remove();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(canvas.getByRole("heading", { name: "The page behind" })).toHaveFocus());
  },
};

/** The editors use the wide one. A long name wraps and nothing is cut off. */
export const WideAndLong = {
  args: { wide: true, subtitle: "", title: `Rule: ${"install-every-machine-in-the-back-room-".repeat(6)}` },
  play: async ({ canvas }) => {
    await open(canvas);
  },
};

/** On a phone the actions wrap under each other. */
export const Phone = { ...Default, globals: { viewport: { value: "phone320" } } };
