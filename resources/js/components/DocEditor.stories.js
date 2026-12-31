import { ref } from "vue";
import { expect, fireEvent, waitFor } from "storybook/test";
import { realUser } from "../../../.storybook/kit/user.js";
import DocEditor from "./DocEditor.vue";

const text = `[server]\nip = "192.0.2.10"\n\n[api]\ntoken = "example"\n`;

export default {
  title: "Parts/DocEditor",
  component: DocEditor,
  args: { label: "The configuration file", modelValue: text },
  render: (args) => ({
    components: { DocEditor },
    setup: () => ({ args, value: ref(args.modelValue) }),
    template: `<DocEditor v-bind="args" v-model="value" /><button>After it</button>`,
  }),
};

/** Tab indents. Escape and then Tab leaves, so the keyboard is never stuck in it. Shift and Tab goes back. */
export const Default = {
  play: async ({ canvas, userEvent }) => {
    const user = await realUser();
    const editor = canvas.getByRole("textbox", { name: "The configuration file" });
    await userEvent.click(editor);
    editor.setSelectionRange(0, 0);
    await user.keyboard("{Tab}");
    await waitFor(() => expect(editor).toHaveValue(`  ${text}`));
    await waitFor(() => expect(editor.selectionStart).toBe(2));
    await expect(editor).toHaveFocus();

    // Escape and then typing is typing again: Tab indents.
    await user.keyboard("{Escape}#{Tab}");
    await waitFor(() => expect(editor).toHaveValue(`  #  ${text}`));

    await user.keyboard("{Escape}{Tab}");
    await expect(canvas.getByRole("button", { name: "After it" })).toHaveFocus();
    await user.keyboard("{Shift>}{Tab}{/Shift}");
    await expect(editor).toHaveFocus();
    await user.keyboard("{Shift>}{Tab}{/Shift}");
    await expect(editor).not.toHaveFocus();
  },
};

export const Checking = { args: { checking: true } };
export const WouldLoad = { args: { ok: true } };

/** The line the server named is marked beside the text. */
export const Problems = {
  args: { problems: ["TOML parse error at line 2, column 6: expected a string", "`ip` is not an address"] },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("textbox")).toBeInvalid();
    await expect(canvas.getByText("2", { exact: true })).toHaveClass("text-rose-300");
    await expect(canvas.getByRole("status")).toHaveTextContent("is not an address");
  },
};

export const ProblemWithNoLine = { args: { problems: ["the server address is missing"] } };

/** The numbers scroll with the text. */
export const LongFile = {
  args: { modelValue: Array.from({ length: 200 }, (_, i) => `# line ${i + 1}`).join("\n") },
  play: async ({ canvas }) => {
    const editor = canvas.getByRole("textbox");
    editor.scrollTop = 400;
    await fireEvent.scroll(editor);
    await expect(canvas.getByText("1", { exact: true }).parentElement.scrollTop).toBe(editor.scrollTop);
  },
};
