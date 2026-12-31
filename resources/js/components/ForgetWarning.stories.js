import { expect } from "storybook/test";
import ForgetWarning from "./ForgetWarning.vue";

/** The title of the dialog around it names the machine. */
export default { title: "Machines/ForgetWarning", component: ForgetWarning };

export const One = {
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/Its history, pin, one-shot and tags are deleted/)).toBeVisible();
    await expect(canvas.getByText(/erases everything on its disks/)).toBeVisible();
  },
};

export const Many = {
  args: { many: true },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/erases everything on their disks/)).toBeVisible();
  },
};
