import { expect, fn } from "storybook/test";
import LoadFailed from "./LoadFailed.vue";

export default {
  title: "Parts/LoadFailed",
  component: LoadFailed,
  args: { what: "the machines", error: new Error("This server is not answering. Is it still running?"), onRetry: fn() },
};

export const Default = {
  play: async ({ canvas, userEvent, args }) => {
    await expect(canvas.getByRole("alert")).toHaveTextContent(/Could not load the machines.\s*This server is not answering/);
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(args.onRetry).toHaveBeenCalledOnce();
  },
};

/** The server's own words can be long, and have no spaces in them. */
export const LongReason = {
  args: { error: new Error(`could not open sqlite:///srv/kindling/storage/${"a-very-long-directory-name/".repeat(8)}kindling.db`) },
};
