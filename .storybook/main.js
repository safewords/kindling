/** @type { import('@storybook/vue3-vite').StorybookConfig } */
export default {
  framework: "@storybook/vue3-vite",
  stories: ["../resources/js/**/*.mdx", "../resources/js/**/*.stories.js"],
  addons: ["@storybook/addon-docs", "@storybook/addon-a11y", "@storybook/addon-vitest"],
  storySorts: [{ order: ["Guide", "App", "Pages", "Policy", "Machines", "Parts"], method: "alphabetical" }],
  core: { disableTelemetry: true, disableWhatsNewNotifications: true },
  viteFinal(config) {
    // The Rust server's half of vite.config.js: its dev-server marker file, and
    // the entries its templates name. Neither belongs in a Storybook.
    config.plugins = config.plugins.flat(Infinity).filter((plugin) => plugin?.name !== "rainier");
    if (config.build) {
      delete config.build.manifest;
      delete config.build.rolldownOptions;
    }
    return config;
  },
};
