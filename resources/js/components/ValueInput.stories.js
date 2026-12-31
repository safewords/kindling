import { ref } from "vue";
import { expect, fireEvent, fn } from "storybook/test";
import ValueInput from "./ValueInput.vue";

/** The box for a condition's value. Which one is up to the fact and the operator. */
export default {
  title: "Policy/ValueInput",
  component: ValueInput,
  args: { "onUpdate:modelValue": fn() },
  render: (args) => ({
    components: { ValueInput },
    setup: () => ({ args, value: ref(args.modelValue) }),
    template: `<ValueInput v-bind="args" v-model="value" />`,
  }),
};

const last = (args) => args["onUpdate:modelValue"].mock.lastCall[0];

/** Several values: Enter, a comma or leaving the box adds what was typed. Backspace in an empty box takes the last one off. */
export const List = {
  args: { fact: "tag", op: "has_any", modelValue: ["lab"] },
  play: async ({ canvas, userEvent, args }) => {
    const box = canvas.getByRole("textbox");
    await userEvent.type(box, "hold, lab,{Enter}rack-2{Enter}");
    await expect(last(args)).toEqual(["lab", "hold", "rack-2"]);
    await userEvent.type(box, "   {Enter}");
    await expect(last(args)).toEqual(["lab", "hold", "rack-2"]);
    await userEvent.clear(box);
    await userEvent.type(box, "{Backspace}");
    await expect(last(args)).toEqual(["lab", "hold"]);
    await userEvent.type(box, "half");
    await userEvent.type(box, "{Backspace}");
    await userEvent.tab();
    await expect(last(args)).toEqual(["lab", "hold", "hal"]);
    // The button goes with the word, so the keyboard goes to the box.
    await userEvent.click(canvas.getByRole("button", { name: "Remove lab" }));
    await expect(last(args)).toEqual(["hold", "hal"]);
    await expect(box).toHaveFocus();
  },
};

/** The server takes one value without a list around it. Adding to it makes the list. */
export const OneWithoutAList = {
  args: { fact: "vendor", op: "in", modelValue: "Example Computers" },
  play: async ({ canvas, userEvent, args }) => {
    await userEvent.type(canvas.getByRole("textbox"), "Sample Servers{Enter}");
    await expect(last(args)).toEqual(["Example Computers", "Sample Servers"]);
  },
};

/** Used for "Add tags" as well, where the fact's own name would not say which. */
export const Labelled = {
  args: { fact: "tag", op: "has_any", modelValue: [], label: "Remove tags" },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("textbox", { name: /^Remove tags/ })).toBeVisible();
  },
};

export const Text = {
  args: { fact: "hostname", op: "equals", modelValue: "" },
  play: async ({ canvas, userEvent, args }) => {
    await userEvent.type(canvas.getByRole("textbox", { name: "Hostname" }), "lab-01");
    await expect(last(args)).toBe("lab-01");
  },
};

/** Emptied is empty, not nought: a rule on 0 boots is a real rule. */
export const Number = {
  args: { fact: "boot_count", op: "gte", modelValue: 3 },
  play: async ({ canvas, userEvent, args }) => {
    const box = canvas.getByRole("spinbutton", { name: "Boots so far" });
    await userEvent.clear(box);
    await expect(last(args)).toBeNull();
    await userEvent.type(box, "5");
    await expect(last(args)).toBe(5);
  },
};

export const Range = {
  args: { fact: "boot_count", op: "between", modelValue: [0, 3] },
  play: async ({ canvas, args }) => {
    await fireEvent.input(canvas.getByLabelText("Boots so far, from"), { target: { value: "1" } });
    await fireEvent.input(canvas.getByLabelText("Boots so far, to"), { target: { value: "" } });
    await expect(last(args)).toEqual([1, null]);
  },
};

export const TimeWindow = {
  args: { fact: "time", op: "between", modelValue: ["22:00", "06:00"] },
  play: async ({ canvas, args }) => {
    await fireEvent.input(canvas.getByLabelText("Time of day, from"), { target: { value: "23:00" } });
    await fireEvent.input(canvas.getByLabelText("Time of day, to"), { target: { value: "05:30" } });
    await expect(last(args)).toEqual(["23:00", "05:30"]);
  },
};

export const YesOrNo = {
  args: { fact: "known", op: "is", modelValue: true },
  play: async ({ canvas, userEvent, args }) => {
    await expect(canvas.getByRole("button", { name: "yes" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(canvas.getByRole("button", { name: "no" }));
    await expect(last(args)).toBe(false);
  },
};

export const OneChoice = {
  args: { fact: "stage", op: "equals", modelValue: "firmware" },
  play: async ({ canvas, userEvent, args }) => {
    await userEvent.selectOptions(canvas.getByRole("combobox", { name: "Boot stage" }), "ipxe");
    await expect(last(args)).toBe("ipxe");
  },
};

export const SeveralChoices = {
  args: { fact: "weekday", op: "in", modelValue: ["sat"] },
  play: async ({ canvas, userEvent, args }) => {
    await userEvent.click(canvas.getByRole("button", { name: "sun" }));
    await expect(last(args)).toEqual(["sat", "sun"]);
    await userEvent.click(canvas.getByRole("button", { name: "sat" }));
    await expect(last(args)).toEqual(["sun"]);
  },
};

/** "Is known" compares with nothing. */
export const Nothing = { args: { fact: "hostname", op: "exists" } };

/** A list that has not been given a value yet. */
export const NoValueYet = { args: { fact: "vendor", op: "glob", modelValue: undefined } };

export const LongValues = {
  args: { fact: "product", op: "glob", modelValue: Array.from({ length: 12 }, (_, i) => `A-machine-with-a-very-long-model-name-${i}*`) },
  globals: { viewport: { value: "phone320" } },
};
