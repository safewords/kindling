import { ref } from "vue";
import { expect, fn, waitFor, within } from "storybook/test";
import ConditionNode from "./ConditionNode.vue";

/** One row, or one group of rows. The story keeps the tree, as the builder does. */
export default {
  title: "Policy/ConditionNode",
  component: ConditionNode,
  args: { root: true, onChange: fn() },
  render: (args) => ({
    components: { ConditionNode },
    setup() {
      const node = ref(JSON.parse(JSON.stringify(args.node)));
      const { node: _, onChange, ...rest } = args;
      return { rest, node, onChange };
    },
    template: `<ConditionNode v-bind="rest" :node="node" @replace="node = $event" /><output class="sr-only" data-testid="tree">{{ JSON.stringify(node) }}</output>`,
  }),
};

const tree = (canvas) => JSON.parse(canvas.getByTestId("tree").textContent);
const vendor = { fact: "vendor", op: "glob", value: ["Example*"] };
const known = { fact: "known", op: "is", value: false };

export const Group = {
  args: { node: { all: [vendor, known] } },
  play: async ({ canvas, userEvent }) => {
    // A group inside a group is there for the other way of joining.
    await userEvent.click(canvas.getByRole("button", { name: "+ group" }));
    await expect(tree(canvas).all[2]).toHaveProperty("any");
    await userEvent.click(canvas.getByRole("button", { name: "Remove this group" }));

    await userEvent.click(canvas.getByRole("button", { name: "any of" }));
    await userEvent.click(canvas.getByRole("button", { name: "any of" }));
    await expect(tree(canvas)).toEqual({ any: [vendor, known] });
    await expect(canvas.getByText("at least one condition below must hold")).toBeVisible();

    await userEvent.click(canvas.getByRole("button", { name: "+ condition" }));
    await expect(tree(canvas).any).toHaveLength(3);
    await userEvent.click(canvas.getByRole("button", { name: "+ group" }));
    await expect(tree(canvas).any[3]).toHaveProperty("all");

    // The button goes with the row, so the keyboard goes to the one that adds a row.
    await userEvent.click(canvas.getAllByRole("button", { name: "Remove this condition" })[0]);
    await expect(tree(canvas).any[0]).toEqual(known);
    await waitFor(() => expect(canvas.getAllByRole("button", { name: "+ condition" })[0]).toHaveFocus());
  },
};

/** What is half typed in one row stays with it when the row above goes. */
export const RemovingARow = {
  args: { node: { all: [vendor, { fact: "product", op: "glob", value: [] }] } },
  play: async ({ canvas, userEvent }) => {
    const product = canvas.getByRole("textbox", { name: /^Product/ });
    await userEvent.type(product, "Tower");
    canvas.getAllByRole("button", { name: "Remove this condition" })[0].click();
    await waitFor(() => expect(tree(canvas).all).toHaveLength(1));
    await waitFor(() => expect(tree(canvas).all).toEqual([{ fact: "product", op: "glob", value: ["Tower"] }]));
  },
};

/** Turned around, and back. The button keeps the keyboard. */
export const Not = {
  args: { node: { all: [known, { any: [vendor] }] } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getAllByRole("button", { name: "not: turn this around" })[0]);
    await expect(tree(canvas).all[0]).toEqual({ not: known });
    const back = canvas.getByRole("button", { name: "not: turn this back" });
    await waitFor(() => expect(back).toHaveFocus());

    // A change inside it is a change to what is turned around.
    await userEvent.click(within(back.parentElement).getByRole("button", { name: "not: turn this around" }));
    await expect(tree(canvas).all[0]).toEqual({ not: { not: known } });
    await userEvent.click(canvas.getAllByRole("button", { name: "not: turn this back" })[0]);
    await userEvent.click(canvas.getByRole("button", { name: "not: turn this back" }));
    await expect(tree(canvas).all[0]).toEqual(known);

    await userEvent.click(canvas.getByRole("button", { name: "not: turn this group around" }));
    await expect(tree(canvas).all[1]).toEqual({ not: { any: [vendor] } });
    await userEvent.click(canvas.getByRole("button", { name: "Remove this group" }));
    await expect(tree(canvas).all).toEqual([known]);
  },
};

/** The operators and the box follow the fact. */
export const ChangingWhatIsAsked = {
  args: { node: vendor, root: false },
  play: async ({ canvas, userEvent }) => {
    const fact = canvas.getByRole("combobox", { name: "What to look at" });
    const op = canvas.getByRole("combobox", { name: "How to compare it" });
    // One value is still that value when it is asked for exactly.
    await userEvent.selectOptions(op, "equals");
    await expect(tree(canvas)).toEqual({ ...vendor, op: "equals", value: "Example*" });
    await userEvent.selectOptions(op, "in");
    await expect(tree(canvas).value).toEqual(["Example*"]);
    // Several stay several.
    await userEvent.type(canvas.getByRole("textbox"), "Sample*{Enter}");
    await userEvent.selectOptions(op, "equals");
    await expect(tree(canvas).value).toEqual(["Example*", "Sample*"]);
    await userEvent.selectOptions(op, "exists");
    await expect(tree(canvas)).toEqual({ fact: "vendor", op: "exists" });
    await userEvent.selectOptions(op, "glob");
    await expect(tree(canvas).value).toEqual([]);
    await userEvent.selectOptions(op, "equals");
    await expect(tree(canvas).value).toBe("");
    await userEvent.selectOptions(op, "not_equals");
    await userEvent.selectOptions(op, "contains");
    await expect(tree(canvas).value).toEqual([]);

    await userEvent.selectOptions(fact, "hostname");
    await expect(tree(canvas)).toEqual({ fact: "hostname", op: "contains", value: [] });
    await userEvent.selectOptions(fact, "var");
    await userEvent.type(canvas.getByRole("textbox", { name: "Variable name" }), "role");
    await expect(tree(canvas).key).toBe("role");
    await userEvent.selectOptions(fact, "boot_count");
    await expect(tree(canvas)).toEqual({ fact: "boot_count", op: "gte", value: 3 });
  },
};

/** Known only once iPXE runs, so a rule on it never decides at the DHCP stage. It says so. */
export const OnlyKnownLater = {
  args: { node: { fact: "product", op: "glob", value: ["Tower*"] }, root: false },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("ipxe only")).toBeVisible();
  },
};

export const EmptyAll = {
  args: { node: { all: [] } },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No conditions: this matches every machine.")).toBeVisible();
  },
};

export const EmptyAny = {
  args: { node: { any: [] } },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByText(/can never hold/)).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "+ group" }));
    await expect(tree(canvas).any[0]).toHaveProperty("all");
  },
};

/** Four levels, on a phone. */
export const Deep = {
  args: { node: { all: [vendor, { any: [known, { all: [{ not: vendor }, { any: [{ fact: "time", op: "between", value: ["22:00", "06:00"] }] }] }] }] } },
  globals: { viewport: { value: "phone320" } },
};
