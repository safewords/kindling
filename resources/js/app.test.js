import { afterEach, beforeEach, expect, test, vi } from "vitest";
// Built once here, so that is not part of what a test waits for.
import "./App.vue";
import { setToken } from "./lib/api.js";

const sockets = [];

beforeEach(() => {
  sockets.length = 0;
  setToken("example-token");
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500 })));
  vi.stubGlobal("scrollTo", () => {});
  vi.stubGlobal(
    "WebSocket",
    class {
      constructor(url) {
        sockets.push(url);
      }
    },
  );
  history.replaceState(null, "", "/events");
});
afterEach(() => {
  document.body.innerHTML = "";
  vi.resetModules();
});

test("it starts on the page in the address, with what the document said about the server", async () => {
  document.body.innerHTML = '<div id="app" data-name="lab" data-server="192.0.2.10" data-base="http://192.0.2.10" data-version="1.2.3"></div>';
  await import("./app.js");
  await vi.waitFor(() => expect(document.querySelector("h1")?.textContent).toBe("Boot log"));
  expect(document.title).toBe("Boot log · lab");
  expect((await import("./lib/api.js")).session).toMatchObject({ name: "lab", server: "192.0.2.10", base: "http://192.0.2.10", version: "1.2.3" });
  expect(sockets).toHaveLength(1);
});

test("a document that says nothing is not a blank page", async () => {
  document.body.innerHTML = '<div id="app"></div>';
  await import("./app.js");
  expect((await import("./lib/api.js")).session).toMatchObject({ name: "kindling", server: "", base: "", version: "" });
});
