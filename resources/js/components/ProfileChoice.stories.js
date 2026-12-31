import { expect } from "storybook/test";
import { profiles } from "../test/fixtures/api.js";
import ProfileChoice from "./ProfileChoice.vue";

/** What a pin and a one-shot both ask. It says what the choice would do to the machine before it is made. */
export default {
  title: "Machines/ProfileChoice",
  component: ProfileChoice,
  args: { modelValue: "ubuntu-2404", profiles: profiles(), mode: "once", machines: "02:00:00:11:22:33" },
};

export const Once = {
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/everything on the disks of 02:00:00:11:22:33 is erased/)).toBeVisible();
    await expect(canvas.getByText(/kindling keeps no copy and cannot undo it/)).toHaveTextContent("at the next boot.");
    await expect(canvas.getByLabelText("Profile")).toHaveAccessibleDescription("Wipes the disk.");
  },
};

/** A pin to an installer is worse: it installs again at every boot. */
export const Pin = {
  args: { mode: "pin", machines: "3 machines", many: true },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/again at every boot after it/)).toBeVisible();
  },
};

export const OnceForMany = {
  args: { machines: "3 machines", many: true },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/each machine is served its script/)).toBeVisible();
  },
};

/** Booting the disk erases nothing, so nothing is said about it. */
export const LocalDisk = {
  args: { modelValue: "local-disk" },
  play: async ({ canvas }) => {
    await expect(canvas.queryByText(/is erased/)).not.toBeInTheDocument();
  },
};

/** No policy yet: where to make a profile. */
export const NoProfiles = {
  args: { profiles: [], modelValue: "" },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("link", { name: "Policy screen" })).toHaveAttribute("href", "/policy?tab=profiles");
  },
};

/** The policy could not be read, which is not the same as having none. */
export const NotLoaded = {
  args: { profiles: null, modelValue: "" },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/could not be loaded/)).toBeVisible();
  },
};
