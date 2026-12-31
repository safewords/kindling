import { ref } from "vue";
import { expect } from "storybook/test";
import ConditionBuilder from "./ConditionBuilder.vue";

/** The tree, and the sentence it comes to. */
export default {
  title: "Policy/ConditionBuilder",
  component: ConditionBuilder,
  render: (args) => ({
    components: { ConditionBuilder },
    setup: () => ({ args, value: ref(JSON.parse(JSON.stringify(args.modelValue))) }),
    template: `<ConditionBuilder v-bind="args" v-model="value" />`,
  }),
};

export const Default = {
  args: {
    modelValue: {
      all: [
        { fact: "known", op: "is", value: false },
        { not: { any: [{ fact: "tag", op: "has_any", value: ["hold", "no-install"] }, { fact: "time", op: "between", value: ["22:00", "06:00"] }] } },
      ],
    },
  },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByText("Reads as:").parentElement).toHaveTextContent(
      "Has booted here before is no and not (Tags include any of hold | no-install or Time of day is between 22:00 and 06:00)",
    );
    await userEvent.click(canvas.getAllByRole("button", { name: "any of" })[0]);
    await expect(canvas.getByText("Reads as:").parentElement).toHaveTextContent("is no or not");
  },
};

export const Empty = {
  args: { modelValue: { all: [] }, emptyHint: "every machine: a catch-all" },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Reads as:").parentElement).toHaveTextContent("every machine: a catch-all");
  },
};

export const EmptyWithNoHint = {
  args: { modelValue: { all: [] } },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Reads as:").parentElement).toHaveTextContent("Reads as: anything");
  },
};
