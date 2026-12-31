import { expect } from "storybook/test";
import RuleTrace from "./RuleTrace.vue";

export default { title: "Policy/RuleTrace", component: RuleTrace };

/** Every outcome the server gives. */
export const Default = {
  args: {
    trace: [
      { rule: "classify-storage", outcome: "matched", profile: null, superseded: false, stopped: false },
      { rule: "network-gear", outcome: "no-match", field: "device_class", detail: "device_class is physical, not network" },
      { rule: "by-serial", outcome: "no-match", field: "serial" },
      { rule: "install-new-machines", outcome: "excluded" },
      { rule: "rack-installs", outcome: "matched", profile: "ubuntu-2404", superseded: false, stopped: true },
      { rule: "menu-for-everybody", outcome: "matched", profile: "menu", superseded: true, stopped: false },
      { rule: "reimage-overnight", outcome: "disabled" },
    ],
  },
  play: async ({ canvas }) => {
    const said = (rule) => canvas.getByText(rule).closest("tr");
    await expect(said("classify-storage")).toHaveTextContent("matched (tags and variables only)");
    await expect(said("network-gear")).toHaveTextContent("no match: device_class is physical, not network");
    await expect(said("by-serial")).toHaveTextContent("no match: serial");
    await expect(said("rack-installs")).toHaveTextContent("matched → ubuntu-2404, stops here");
    await expect(said("menu-for-everybody")).toHaveTextContent("but an earlier rule had chosen");
    await expect(said("reimage-overnight")).toHaveTextContent("turned off");
  },
};

export const LongNames = {
  args: { trace: [{ rule: "a-rule-with-a-very-long-name-".repeat(5), outcome: "no-match", field: "product", detail: "product is ".repeat(20) }] },
  globals: { viewport: { value: "phone320" } },
};
