import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createApp, h, nextTick } from "vue";

let live;
let session;
let sockets;
let visible = "visible";
let refuse = false;

/** A connection that does what the test says and nothing else. */
class Socket {
  static OPEN = 1;
  readyState = 0;
  sent = [];
  constructor(url) {
    if (refuse) throw new DOMException("no", "SecurityError");
    this.url = url;
    sockets.push(this);
  }
  open() {
    this.readyState = 1;
    this.onopen();
  }
  says(data) {
    this.onmessage({ data: typeof data === "string" ? data : JSON.stringify(data) });
  }
  hello() {
    this.open();
    this.says({ type: "hello", data: {} });
  }
  send(text) {
    this.sent.push(text);
  }
  // Without `onclose`: a dead connection does not say that it is.
  close() {
    this.readyState = 2;
  }
  drop() {
    this.readyState = 3;
    this.onclose();
  }
}

/** Mount something that listens, and return what stops it. */
function listen(handlers) {
  const app = createApp({ setup: () => (live.useLive(handlers), () => h("i")) });
  app.mount(document.createElement("div"));
  return () => app.unmount();
}
const last = () => sockets.at(-1);
const waitForRetry = () => vi.advanceTimersByTime(20_000);

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  sockets = [];
  visible = "visible";
  refuse = false;
  vi.stubGlobal("WebSocket", Socket);
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visible);
  ({ session } = await import("./api.js"));
  session.token = "example-token";
  live = await import("./live.js");
});
afterEach(() => {
  // Whatever this copy still has running must not act on the next test.
  vi.clearAllTimers();
  session.token = "";
  vi.useRealTimers();
});

test("the token is the first thing said, and never in the address", () => {
  live.startLive();
  live.startLive();
  expect(sockets).toHaveLength(1);
  expect(last().url).toBe(`ws://${location.host}/ws/live`);
  expect(live.live.state).toBe("connecting");
  last().open();
  expect(last().sent).toEqual(["auth example-token"]);
  expect(live.live.state).toBe("connecting");
  last().says({ type: "hello" });
  expect(live.live.state).toBe("live");
});

test("over https it is wss", () => {
  vi.stubGlobal("location", { protocol: "https:", host: "boot.example.com" });
  live.startLive();
  expect(last().url).toBe("wss://boot.example.com/ws/live");
  vi.stubGlobal("location", window.location);
});

test("a message reaches those who asked for it, until they go", () => {
  const event = vi.fn();
  const stop = listen({ event });
  live.startLive();
  last().hello();
  last().says({ type: "event", data: { id: 1 } });
  last().says({ type: "host", data: {} });
  last().says({ type: "pong" });
  last().says("not json");
  last().says("null");
  expect(event.mock.calls).toEqual([[{ id: 1 }]]);
  stop();
  last().says({ type: "event", data: { id: 2 } });
  expect(event).toHaveBeenCalledTimes(1);
});

test("one page's mistake does not stop the next page hearing it", () => {
  const said = vi.spyOn(console, "error").mockImplementation(() => {});
  const event = vi.fn();
  listen({ event: () => { throw new Error("mine"); } });
  listen({ event });
  live.startLive();
  last().hello();
  last().says({ type: "event", data: 1 });
  expect(event).toHaveBeenCalledWith(1);
  expect(said).toHaveBeenCalledOnce();
});

test("after a gap every page loads again", () => {
  const resync = vi.fn();
  listen({ resync });
  live.startLive();
  last().hello();
  expect(resync).not.toHaveBeenCalled();
  last().drop();
  expect(live.live.state).toBe("reconnecting");
  vi.advanceTimersByTime(700);
  expect(sockets).toHaveLength(2);
  last().hello();
  expect(resync).toHaveBeenCalledTimes(1);
  expect(live.live.attempts).toBe(0);
});

test("a first connection that took several tries missed something too", () => {
  const resync = vi.fn();
  listen({ resync });
  live.startLive();
  last().drop();
  vi.advanceTimersByTime(700);
  last().hello();
  expect(resync).toHaveBeenCalledTimes(1);
});

test("it waits longer each time, and never very long", () => {
  vi.spyOn(Math, "random").mockReturnValue(0.5);
  live.startLive();
  const waits = [];
  for (let i = 0; i < 8; i += 1) {
    last().drop();
    const before = sockets.length;
    let waited = 0;
    while (sockets.length === before) {
      vi.advanceTimersByTime(500);
      waited += 500;
    }
    waits.push(waited);
  }
  expect(waits).toEqual([500, 1000, 2000, 4000, 8000, 15000, 15000, 15000]);
});

test("a connection that died without a word is replaced at once, and its late goodbye is ignored", () => {
  live.startLive();
  last().hello();
  vi.advanceTimersByTime(25_000);
  expect(last().sent.at(-1)).toBe("ping");
  last().says({ type: "pong" });
  const dead = last();
  dead.readyState = 2;
  const said = dead.sent.length;
  vi.advanceTimersByTime(75_000);
  expect(dead.sent).toHaveLength(said);
  expect(live.live.state).toBe("reconnecting");
  waitForRetry();
  expect(sockets).toHaveLength(2);
  last().hello();
  dead.onclose();
  expect(live.live.state).toBe("live");
  waitForRetry();
  expect(sockets).toHaveLength(2);
});

test("a browser that refuses the connection is tried again later", () => {
  refuse = true;
  live.startLive();
  expect(live.live.attempts).toBe(1);
  refuse = false;
  waitForRetry();
  expect(sockets).toHaveLength(1);
});

test("without a token there is nothing to connect with, until one is saved", () => {
  const resync = vi.fn();
  listen({ resync });
  session.token = "";
  live.startLive();
  expect(sockets).toHaveLength(0);
  expect(live.live.state).toBe("reconnecting");
  session.token = "example-token";
  live.restartLive();
  expect(sockets).toHaveLength(1);
  expect(resync).toHaveBeenCalledTimes(1);
  // A new token: the old connection goes, and its end is not a loss.
  const old = last();
  live.restartLive();
  expect(old.readyState).toBe(2);
  old.onclose();
  expect(sockets).toHaveLength(2);
});

test("while it is down the pages ask on a timer, but not in a hidden tab", () => {
  const resync = vi.fn();
  listen({ resync });
  session.token = "";
  live.startLive();
  vi.advanceTimersByTime(10_000);
  expect(resync).toHaveBeenCalledTimes(1);
  visible = "hidden";
  vi.advanceTimersByTime(10_000);
  expect(resync).toHaveBeenCalledTimes(1);
  visible = "visible";
  session.token = "example-token";
  live.restartLive();
  last().hello();
  resync.mockClear();
  vi.advanceTimersByTime(10_000);
  expect(resync).not.toHaveBeenCalled();
});

test("a tab brought to the front does not wait out a long pause, and does not connect twice", () => {
  live.startLive();
  for (let i = 0; i < 5; i += 1) {
    last().drop();
    waitForRetry();
  }
  last().drop();
  const before = sockets.length;
  visible = "hidden";
  document.dispatchEvent(new Event("visibilitychange"));
  expect(sockets).toHaveLength(before);
  visible = "visible";
  document.dispatchEvent(new Event("visibilitychange"));
  document.dispatchEvent(new Event("visibilitychange"));
  expect(sockets).toHaveLength(before + 1);
  waitForRetry();
  expect(sockets).toHaveLength(before + 1);
});

test("forty machines in two seconds are a few questions, and a page that is left asks none", async () => {
  const ask = vi.fn();
  const free = live.coalesced(ask);
  for (let i = 0; i < 40; i += 1) {
    free();
    vi.advanceTimersByTime(50);
  }
  expect(ask.mock.calls.length).toBeGreaterThan(1);
  expect(ask.mock.calls.length).toBeLessThan(5);
  free.cancel();
  ask.mockClear();

  let later;
  const app = createApp({ setup: () => ((later = live.coalesced(ask, 100)), () => h("i")) });
  app.mount(document.createElement("div"));
  await nextTick();
  later();
  app.unmount();
  vi.advanceTimersByTime(1000);
  expect(ask).not.toHaveBeenCalled();
});
