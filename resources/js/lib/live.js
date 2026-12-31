import { getCurrentInstance, onBeforeUnmount, reactive } from "vue";
import { session } from "./api.js";

/**
 * The one connection to `/ws/live`, shared by every screen.
 *
 * One rather than one per page, because pages come and go with navigation and
 * a socket per page would reconnect on every click — and a boot event that
 * arrived in the gap would be on nobody's screen. The connection outlives the
 * pages; pages only subscribe and unsubscribe.
 *
 * The feed needs the API token, like the API it mirrors. A browser cannot put
 * a header on a WebSocket, and a token in the address would be in every access
 * log, so it is the first message sent: `auth <token>`. The server says
 * nothing until it has it, and closes a connection that sends anything else.
 * With no token saved there is nothing to connect with, so this waits for one.
 *
 * What arrives is `{ type, data }`: `event` (a boot log row), `host` (a
 * machine as it now is), `host.forgotten`, `policy`, `config`, and `resync`.
 * The shapes are the read API's own, so a page patches its state with the
 * same objects it loaded.
 *
 * `resync` is the one every page must handle, and the answer is always "load
 * again". The server sends it when this browser fell behind and messages were
 * dropped; this module sends it to the pages itself after a reconnect,
 * because whatever happened while the connection was down was not heard
 * either. A page that reloads on `resync` can never be quietly wrong.
 */

/** What the indicator in the header shows. */
export const live = reactive({
  /** `connecting` | `live` | `reconnecting` */
  state: "connecting",
  /** Consecutive failed attempts, which is what the backoff is counted in. */
  attempts: 0,
});

const listeners = new Map();

// The browser pings on this interval, and the server drops a connection that
// has said nothing for 90 seconds — see `SILENCE` in `sockets/live.rs`.
const HEARTBEAT_MS = 25_000;
// No message at all — not even the pong — for this long means the connection
// is dead without having said so. A laptop waking from sleep is the usual
// case: the socket still looks open and nothing will ever arrive on it.
const DEAD_AFTER_MS = 60_000;
// Backoff: 0.5s, 1s, 2s … capped. The cap is short because the usual reason
// to be disconnected is somebody restarting this server, and they are looking
// at the screen waiting for it to come back.
const BACKOFF_BASE_MS = 500;
const BACKOFF_CAP_MS = 15_000;

let socket = null;
let heartbeat = null;
let retry = null;
let lastHeard = 0;
let everConnected = false;

function url() {
  const scheme = location.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${location.host}/ws/live`;
}

function dispatch(type, data) {
  for (const fn of listeners.get(type) || []) {
    try {
      fn(data);
    } catch (e) {
      // One page's bad handler must not stop the others hearing the message.
      console.error(`live: a handler for \`${type}\` threw`, e);
    }
  }
}

function connect() {
  clearTimeout(retry);
  retry = null;
  // One at a time: two would deliver every message twice.
  if (socket) return;

  // Nothing to present yet. `restartLive` is called when a token is saved.
  if (!session.token) {
    live.state = "reconnecting";
    return;
  }

  let ws;
  try {
    ws = new WebSocket(url());
  } catch {
    scheduleReconnect();
    return;
  }
  socket = ws;

  ws.onopen = () => {
    lastHeard = Date.now();
    // The token first; the greeting that comes back is what says it was
    // accepted, and only then is the feed live.
    ws.send(`auth ${session.token}`);

    clearInterval(heartbeat);
    heartbeat = setInterval(() => {
      if (Date.now() - lastHeard > DEAD_AFTER_MS) {
        // Not left to `onclose`: with nobody at the other end to say goodbye
        // to, the browser waits minutes before it fires.
        ws.close();
        lost();
        return;
      }
      if (ws.readyState === WebSocket.OPEN) ws.send("ping");
    }, HEARTBEAT_MS);
  };

  ws.onmessage = (message) => {
    lastHeard = Date.now();
    let parsed;
    try {
      parsed = JSON.parse(message.data);
    } catch {
      return;
    }
    if (!parsed?.type) return;

    if (parsed.type === "hello") {
      const missed = everConnected || live.attempts > 0;
      live.attempts = 0;
      live.state = "live";
      // A reconnect means a gap nobody heard, so every page loads again. A
      // first connection that worked at once needs no such thing: the pages
      // have only just loaded.
      if (missed) dispatch("resync", { missed: null });
      everConnected = true;
      return;
    }
    if (parsed.type === "pong") return;

    dispatch(parsed.type, parsed.data);
  };

  const lost = () => {
    if (socket !== ws) return;
    socket = null;
    clearInterval(heartbeat);
    live.state = "reconnecting";
    scheduleReconnect();
  };

  // `onclose` always follows an error, so that is the only one listened for.
  ws.onclose = lost;
}

function scheduleReconnect() {
  if (retry) return;
  const delay = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** live.attempts);
  live.attempts += 1;
  // Jittered, so twenty open tabs do not arrive at a restarted server in the
  // same millisecond.
  retry = setTimeout(connect, delay * (0.75 + Math.random() * 0.5));
}

// While the feed is down the screens fall back to what they did before it
// existed: fetching again on a timer. Every page already answers `resync` with
// "load again", so this is the whole of the fallback — and it is what keeps
// the interface useful against a server too old to have `/ws/live`, rather
// than frozen with an amber dot.
const FALLBACK_POLL_MS = 10_000;
setInterval(() => {
  if (live.state !== "live" && document.visibilityState === "visible") {
    dispatch("resync", { missed: null });
  }
}, FALLBACK_POLL_MS);

// A tab brought back to the front should not wait out a long backoff that was
// accumulated while nobody was looking at it.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && live.state === "reconnecting") {
    live.attempts = 0;
    connect();
  }
});

/** Open the connection. Called once, at startup. */
export function startLive() {
  if (!socket && !retry) connect();
}

/**
 * Connect again with the token as it now is, and have every page load again.
 * Called when a token is saved: until then the feed was closed to this tab and
 * the pages' requests were being refused.
 */
export function restartLive() {
  clearTimeout(retry);
  retry = null;
  live.attempts = 0;
  const old = socket;
  socket = null;
  clearInterval(heartbeat);
  if (old) old.close();
  connect();
  dispatch("resync", { missed: null });
}

/**
 * Listen for one type. Returns the function that stops.
 */
function onLive(type, fn) {
  if (!listeners.has(type)) listeners.set(type, new Set());
  listeners.get(type).add(fn);
  return () => listeners.get(type).delete(fn);
}

/**
 * Listen for as long as the calling component is mounted.
 *
 *   useLive({ event: (row) => …, resync: load });
 */
export function useLive(handlers) {
  const stops = Object.entries(handlers).map(([type, fn]) => onLive(type, fn));
  onBeforeUnmount(() => stops.forEach((stop) => stop()));
}

/**
 * A function that runs at most once per `ms`, a moment after it is first asked.
 *
 * What a page wants when forty machines arrive in two seconds and its answer
 * to each is "fetch the counts again": a few fetches, not forty. Not a
 * debounce — a rack that keeps booting is a burst that never ends, and a
 * debounce would wait for it to.
 *
 * One made while a component is being set up is forgotten when it goes, so a
 * page that has been left does not go on asking.
 */
export function coalesced(fn, ms = 500) {
  let timer = null;
  const run = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      fn();
    }, ms);
  };
  run.cancel = () => {
    clearTimeout(timer);
    timer = null;
  };
  if (getCurrentInstance()) onBeforeUnmount(run.cancel);
  return run;
}
