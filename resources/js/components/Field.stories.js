import { expect } from "storybook/test";
import Field from "./Field.vue";

const input = `<input v-bind="field" class="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1" />`;

export default {
  title: "Parts/Field",
  component: Field,
  args: { label: "Name" },
  render: (args) => ({ components: { Field }, setup: () => ({ args }), template: `<Field v-bind="args" v-slot="field">${input}</Field>` }),
};

export const Default = {
  play: async ({ canvas }) => {
    await expect(canvas.getByLabelText("Name")).not.toHaveAttribute("aria-describedby");
  },
};

export const Hint = {
  args: { hint: "What the boot log says fired." },
  play: async ({ canvas }) => {
    await expect(canvas.getByLabelText("Name")).toHaveAccessibleDescription("What the boot log says fired.");
  },
};

/** The problem takes the place of the hint, and the control says that it has one. */
export const Problem = {
  args: { hint: "What the boot log says fired.", error: "Letters, digits, - _ and . only: it goes into a URL." },
  play: async ({ canvas }) => {
    await expect(canvas.getByLabelText("Name")).toBeInvalid();
    await expect(canvas.getByLabelText("Name")).toHaveAccessibleDescription(/^Letters/);
  },
};

/** A hint with markup in it goes in the slot. */
export const HintWithMarkup = {
  render: (args) => ({
    components: { Field },
    setup: () => ({ args }),
    template: `<Field v-bind="args"><template #default="field">${input}</template><template #hint>For example <code>-420</code>.</template></Field>`,
  }),
  play: async ({ canvas }) => {
    await expect(canvas.getByLabelText("Name")).toHaveAccessibleDescription("For example -420.");
  },
};
