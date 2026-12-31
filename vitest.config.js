// The tests. Apart from vite.config.js because the container image builds the
// interface from that file, package.json and resources/ alone.
import { defineConfig } from "vitest/config";
import vue from "@vitejs/plugin-vue";
import tailwindcss from "@tailwindcss/vite";
import { testConfig } from "./.storybook/kit/vitest.js";

export default defineConfig({
  plugins: [vue(), tailwindcss()],
  publicDir: false,
  test: {
    // More pages at once than this and each waits for the others: slower, and
    // on a busy computer a click takes longer than a test may.
    maxWorkers: 3,
    ...testConfig({
      root: import.meta.dirname,
      unit: ["resources/js/**/*.test.js"],
      environment: "jsdom",
      cover: ["resources/js/**/*.{js,vue}"],
      // Made-up API answers and helpers for the tests themselves.
      uncovered: ["resources/js/test/**"],
    }),
  },
});
