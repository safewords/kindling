import { expect, fn } from "storybook/test";
import StaleNotice from "./StaleNotice.vue";

export default {
  title: "Parts/StaleNotice",
  component: StaleNotice,
  args: {
    action: "Load their change",
    default: "Somebody else changed the policy. Saving is refused until you load their change.",
    onLoad: fn(),
  },
};

export const Default = {
  play: async ({ canvas, userEvent, args }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Load their change" }));
    await expect(args.onLoad).toHaveBeenCalledOnce();
  },
};

export const Phone = { globals: { viewport: { value: "phone320" } } };
