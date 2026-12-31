import { beforeEach, expect, test, vi } from "vitest";
import { ApiError, api, ownWrite, session, setToken } from "./api.js";

let calls;
/** What the server says next, and what it was asked. */
function answer(status = 200, body = {}) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path, init) => {
      calls.push({ path, ...init });
      return new Response(status === 204 ? null : typeof body === "string" ? body : JSON.stringify(body), { status });
    }),
  );
}
const refusal = (promise) => promise.then(() => expect.fail("it should have thrown"), (error) => error);

beforeEach(() => {
  setToken("example-token");
  Object.assign(session, { needsToken: false, tokenRefused: false, tokenNotConfigured: false, policyRevision: 12, lastWrite: 0 });
  answer();
});

test.each([
  ["status", [], "GET", "/api/status"],
  ["hosts", [{ search: "a b", tag: "", vendor: null, arch: undefined, limit: 5 }], "GET", "/api/hosts?search=a+b&limit=5"],
  ["hosts", [], "GET", "/api/hosts"],
  ["host", ["02:00:00:11:22:01"], "GET", "/api/hosts/02%3A00%3A00%3A11%3A22%3A01"],
  ["events", [{ limit: 12 }], "GET", "/api/events?limit=12"],
  ["facets", [], "GET", "/api/facets"],
  ["pin", ["m", "p"], "POST", "/api/hosts/m/pin", { profile: "p" }],
  ["unpin", ["m"], "DELETE", "/api/hosts/m/pin"],
  ["once", ["m", "p"], "POST", "/api/hosts/m/once", { profile: "p" }],
  ["clearOnce", ["m"], "DELETE", "/api/hosts/m/once"],
  ["tag", ["m"], "POST", "/api/hosts/m/tags", { add: [], remove: [] }],
  ["tag", ["m", ["a"], ["b"]], "POST", "/api/hosts/m/tags", { add: ["a"], remove: ["b"] }],
  ["forget", ["m"], "DELETE", "/api/hosts/m"],
  ["bulk", [{ macs: ["m"], action: "forget" }], "POST", "/api/hosts/bulk", { macs: ["m"], action: "forget" }],
  ["policy", [], "GET", "/api/policy"],
  ["policySchema", [], "GET", "/api/policy/schema"],
  ["validatePolicy", [{ rule: 1 }], "POST", "/api/policy/validate", { rule: 1 }],
  ["previewPolicy", [{ rule: 1 }], "POST", "/api/policy/preview", { rule: 1 }],
  ["addRule", [{ name: "a" }], "POST", "/api/policy/rules", { name: "a" }],
  ["putRule", ["a b", { name: "c" }], "PUT", "/api/policy/rules/a%20b", { name: "c" }],
  ["removeRule", ["a"], "DELETE", "/api/policy/rules/a"],
  ["setRuleEnabled", ["a", false], "POST", "/api/policy/rules/a/enabled", { enabled: false }],
  ["reorderRules", [["b", "a"]], "POST", "/api/policy/rules/reorder", { order: ["b", "a"] }],
  ["putProfile", ["p", { kind: "ipxe" }], "PUT", "/api/policy/profiles/p", { kind: "ipxe" }],
  ["removeProfile", ["p"], "DELETE", "/api/policy/profiles/p"],
  ["renderProfile", [{ kind: "ipxe" }], "POST", "/api/policy/profiles/render", { kind: "ipxe" }],
  ["putSettings", [{ default_profile: null }], "PUT", "/api/policy/settings", { default_profile: null }],
  ["setBootloader", ["bios", null], "PUT", "/api/policy/bootloaders/bios", { file: null }],
  ["revisions", [], "GET", "/api/policy/revisions"],
  ["revision", [4], "GET", "/api/policy/revisions/4"],
  ["restoreRevision", [4], "POST", "/api/policy/revisions/4/restore"],
  ["templates", [], "GET", "/api/policy/templates"],
  ["saveTemplate", [{ name: "t" }], "POST", "/api/policy/templates", { name: "t" }],
  ["deleteTemplate", [7], "DELETE", "/api/policy/templates/7"],
  ["test", [{ mac: "m" }], "POST", "/api/rules/test", { mac: "m" }],
  ["config", [], "GET", "/api/config"],
  ["validateConfig", ["a = 1"], "POST", "/api/config/validate", { text: "a = 1" }],
  ["saveConfig", ["a = 1"], "PUT", "/api/config", { text: "a = 1" }],
  ["patchConfig", [{ A: null }], "PATCH", "/api/config", { changes: { A: null } }],
])("%s(%j) asks %s %s", async (name, args, method, path, body) => {
  await api[name](...args);
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({ method, path });
  expect(calls[0].body && JSON.parse(calls[0].body)).toEqual(body);
  expect(calls[0].headers["x-pxe-token"]).toBe("example-token");
  expect("content-type" in calls[0].headers).toBe(body !== undefined);
});

test("an edit says which revision it was made against, and nothing else does", async () => {
  await api.addRule({});
  expect(calls[0].headers["x-policy-revision"]).toBe("12");
  await api.validatePolicy({});
  await api.renderProfile({});
  await api.deleteTemplate(1);
  await api.pin("m", "p");
  await api.policy();
  session.policyRevision = null;
  await api.addRule({});
  expect(calls.slice(1).filter((call) => "x-policy-revision" in call.headers)).toEqual([]);
});

test("a change is this tab's own for a few seconds after it is answered", async () => {
  vi.useFakeTimers();
  await api.validatePolicy({});
  await api.policy();
  expect(ownWrite()).toBe(false);

  // The answer takes longer than that, and the feed's news comes with it.
  vi.stubGlobal("fetch", async () => {
    vi.advanceTimersByTime(8000);
    return new Response("{}");
  });
  await api.addRule({});
  expect(ownWrite()).toBe(true);
  vi.advanceTimersByTime(3001);
  expect(ownWrite()).toBe(false);
  vi.useRealTimers();
});

test("the token is kept, trimmed, and forgotten", async () => {
  localStorage.setItem("safewords-pxe.token", "old");
  setToken("  new-token ");
  expect(localStorage.getItem("kindling.token")).toBe("new-token");
  expect(localStorage.getItem("safewords-pxe.token")).toBeNull();
  setToken(null);
  expect(localStorage.getItem("kindling.token")).toBeNull();
  await api.status();
  expect(calls[0].headers).not.toHaveProperty("x-pxe-token");
});

test.each([["kindling.token"], ["safewords-pxe.token"]])("a token saved as %s is used from the start", async (key) => {
  localStorage.clear();
  localStorage.setItem(key, "kept");
  vi.resetModules();
  expect((await import("./api.js")).session.token).toBe("kept");
});

test("nothing saved is no token", async () => {
  localStorage.clear();
  vi.resetModules();
  expect((await import("./api.js")).session.token).toBe("");
});

test("a wrong token is told from a missing one, and any answer clears both", async () => {
  answer(401, { error: "That is not the token." });
  await refusal(api.status());
  expect(session).toMatchObject({ needsToken: true, tokenRefused: true, tokenNotConfigured: false });
  setToken("");
  await refusal(api.status());
  expect(session).toMatchObject({ needsToken: true, tokenRefused: false });
  answer(204);
  expect(await api.forget("m")).toBeNull();
  expect(session).toMatchObject({ needsToken: false, tokenRefused: false, tokenNotConfigured: false });
});

test("503 is about the token only when it names it", async () => {
  answer(503, { error: "database is locked" });
  await refusal(api.status());
  expect(session.needsToken).toBe(false);
  answer(503, { error: "Set PXE_API_TOKEN to open the management API." });
  await refusal(api.status());
  expect(session).toMatchObject({ needsToken: true, tokenNotConfigured: true });
});

test("a refusal is thrown as the server's own sentence", async () => {
  answer(422, { message: "It does not load.", problems: ["one", "two"] });
  const error = await refusal(api.addRule({}));
  expect(error).toBeInstanceOf(ApiError);
  expect(error).toMatchObject({ name: "ApiError", message: "It does not load.", status: 422, problems: ["one", "two"] });
  answer(422, { error: "Invalid.", errors: { name: ["a name is needed"], kind: ["not a kind"] } });
  expect(await refusal(api.addRule({}))).toMatchObject({ message: "Invalid.", problems: ["a name is needed", "not a kind"] });
});

test.each([["<html>Bad gateway</html>"], [""]])("a proxy's error page (%j) is not shown to anybody", async (body) => {
  answer(502, body);
  expect(await refusal(api.status())).toMatchObject({ message: "Something went wrong on the server. Its log says what.", status: 502, problems: [] });
});

test("no answer at all says so", async () => {
  vi.stubGlobal("fetch", async () => {
    throw new TypeError("Failed to fetch");
  });
  expect(await refusal(api.status())).toMatchObject({ message: "This server is not answering. Is it still running?", status: 0 });
  expect(new ApiError("bare")).toMatchObject({ status: 0, problems: [] });
});
