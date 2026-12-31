import { expect, test } from "vitest";
import { missingStories } from "../../.storybook/kit/missingStories.js";

test("every component has stories beside it", () => {
  expect(missingStories(new URL("../..", import.meta.url).pathname, ["resources/js/**/*.vue"])).toEqual([]);
});
