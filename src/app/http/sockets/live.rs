//! `/ws/live` — every change, pushed to every open admin screen.
//!
//! Served by the framework's own WebSocket support on the HTTP port rather
//! than on a listener of its own. An upgrade is a `GET` the same accept loop
//! already takes, so there is no second port to open in a firewall, no second
//! address for the browser to guess, and no second thing that can be half
//! started — which on a boot server, where every listener failing looks the
//! same, is worth more than it would be elsewhere.
//!
//! **Behind the token, like the API it mirrors.** Everything sent here is
//! something `GET /api/hosts` or `GET /api/events` would return, and those
//! need the token, so this does too. A browser cannot put a header on a
//! WebSocket and a token in the address would end up in every access log, so
//! it is presented as the **first message**: `auth <token>`. Until that
//! arrives the socket is subscribed to nothing and is sent nothing, and one
//! that has not said it within a few seconds is closed. With no token
//! configured the upgrade itself is refused, as the API is.
//!
//! No origin check, because nothing here rides on a cookie: a page on another
//! site can open the socket and will be closed for not knowing the token.
//!
//! **One way.** After that the browser sends only a heartbeat. Everything that
//! changes anything stays on the HTTP API.

use std::collections::HashMap;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use chrono::Utc;
use rainier_framework::prelude::*;
use rainier_framework::websocket::{Message, SocketId};
use tokio::sync::broadcast::error::RecvError;
use tokio::task::AbortHandle;

use crate::app::http::middleware::require_token::constant_time_eq;
use crate::app::services::{LiveFeed, LiveUpdate};

/// How long a new connection has to present the token.
///
/// The browser sends it the moment the socket opens. This is only how long a
/// connection that never will is allowed to stay.
const AUTH_WITHIN: Duration = Duration::from_secs(10);

/// What the first message starts with.
const AUTH_PREFIX: &str = "auth ";

/// How long a browser may say nothing before it is presumed gone.
///
/// The browser pings every 25 seconds. The reason this exists at all is that
/// a socket's outgoing queue is unbounded: a laptop that went to sleep holding
/// a half-open connection would otherwise have every boot event on the network
/// queued for it until TCP gave up, which can be hours. This caps that at a
/// minute and a half of messages.
const SILENCE: Duration = Duration::from_secs(90);

/// How often the silence is checked. Coarse on purpose: this is reclaiming
/// memory from a connection that is already dead, not racing anything.
const CHECK_EVERY: Duration = Duration::from_secs(15);

pub struct LiveSocket {
    feed: LiveFeed,
    /// The API token, or `None` when none is configured and the feed is
    /// closed.
    token: Option<String>,
    /// One task per open connection, so `on_close` can stop it. Without that
    /// the task would outlive its socket until the next message happened to
    /// fail to send — which on a quiet network is never.
    connections: Mutex<HashMap<SocketId, Connection>>,
}

enum Connection {
    /// Connected, and has not presented the token yet. Subscribed to nothing.
    Unproven {
        /// Closes the socket if the token never comes.
        deadline: AbortHandle,
    },
    Watching {
        forwarder: AbortHandle,
        /// When the browser was last heard from, in Unix seconds.
        heard: Arc<AtomicI64>,
    },
}

impl Connection {
    fn stop(&self) {
        match self {
            Connection::Unproven { deadline } => deadline.abort(),
            Connection::Watching { forwarder, .. } => forwarder.abort(),
        }
    }
}

impl LiveSocket {
    /// An empty or whitespace-only token is no token, as it is for the API.
    pub fn new(feed: LiveFeed, token: impl Into<String>) -> Self {
        let token = token.into();
        Self {
            feed,
            token: Some(token.trim().to_string()).filter(|token| !token.is_empty()),
            connections: Mutex::new(HashMap::new()),
        }
    }

    /// How many browsers are connected — for a test, and for anyone curious.
    pub fn connections(&self) -> usize {
        self.lock().len()
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<SocketId, Connection>> {
        // The map holds handles, not state a panic could leave half-written.
        self.connections
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn is_the_token(&self, message: &Message) -> bool {
        let (Some(expected), Some(text)) = (&self.token, message.as_text()) else {
            return false;
        };
        text.strip_prefix(AUTH_PREFIX)
            .is_some_and(|given| constant_time_eq(given.trim().as_bytes(), expected.as_bytes()))
    }

    /// Greet a connection that has proved itself, and start forwarding.
    fn watch(&self, socket: &Socket) -> Result<()> {
        // Subscribed before the greeting goes out, so a change that happens
        // while the browser is reading the greeting is not lost between them.
        let mut changes = self.feed.subscribe();
        socket.send(LiveUpdate::Hello { at: Utc::now() }.to_frame().as_ref())?;

        let heard = Arc::new(AtomicI64::new(Utc::now().timestamp()));
        let outbound = socket.clone();
        let last_heard = Arc::clone(&heard);

        let forwarder = tokio::spawn(async move {
            let mut check = tokio::time::interval(CHECK_EVERY);
            check.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);

            loop {
                tokio::select! {
                    change = changes.recv() => {
                        let sent = match change {
                            Ok(frame) => outbound.send(frame.as_ref()),
                            // Dropped messages are not replayed; the browser is
                            // told it missed some and fetches the state afresh.
                            // Replaying would need a history, and the read API
                            // already is one.
                            Err(RecvError::Lagged(missed)) => {
                                outbound.send(LiveUpdate::Resync { missed }.to_frame().as_ref())
                            }
                            Err(RecvError::Closed) => break,
                        };
                        // The socket has gone; `on_close` is on its way.
                        if sent.is_err() {
                            break;
                        }
                    }
                    _ = check.tick() => {
                        let quiet = Utc::now().timestamp() - last_heard.load(Ordering::Relaxed);
                        if quiet > SILENCE.as_secs() as i64 {
                            let _ = outbound.close_with("no heartbeat");
                            break;
                        }
                    }
                }
            }
        });

        let replaced = self.lock().insert(
            socket.id(),
            Connection::Watching {
                forwarder: forwarder.abort_handle(),
                heard,
            },
        );
        if let Some(replaced) = replaced {
            replaced.stop();
        }
        Ok(())
    }
}

#[async_trait]
impl WebSocketHandler for LiveSocket {
    /// With no token configured there is nothing a client could present, so
    /// the upgrade is refused outright — closed, like the API.
    fn authorize(&self, _request: &rainier_framework::http::Request) -> bool {
        self.token.is_some()
    }

    async fn on_connect(&self, socket: &Socket) -> Result<()> {
        // Nothing is sent and nothing is subscribed to yet. The only thing
        // started is the clock on presenting the token.
        let unproven = socket.clone();
        let deadline = tokio::spawn(async move {
            tokio::time::sleep(AUTH_WITHIN).await;
            let _ = unproven.close_with("no token presented");
        });

        self.lock().insert(
            socket.id(),
            Connection::Unproven {
                deadline: deadline.abort_handle(),
            },
        );
        Ok(())
    }

    /// The first message is the token. After that the only thing a browser
    /// sends is a heartbeat, and anything it sends counts as one. The reply is
    /// how the browser knows the server is still there — a browser cannot see
    /// WebSocket ping frames.
    async fn on_message(&self, socket: &Socket, message: Message) -> Result<()> {
        let proven = match self.lock().get(&socket.id()) {
            Some(Connection::Watching { heard, .. }) => {
                heard.store(Utc::now().timestamp(), Ordering::Relaxed);
                true
            }
            Some(Connection::Unproven { .. }) => false,
            // Closed already; a frame that was in flight.
            None => return Ok(()),
        };

        if !proven {
            if self.is_the_token(&message) {
                return self.watch(socket);
            }
            // One try. Whatever this was, it was not the token, and saying
            // which of "wrong" and "malformed" would be telling a stranger
            // something.
            return socket.close_with("unauthorised");
        }

        match message.as_text() {
            Some("ping") => socket.send(LiveUpdate::Pong.to_frame().as_ref()),
            // Anything else is ignored rather than answered with an error: this
            // endpoint takes no instructions, and there is nothing to explain.
            _ => Ok(()),
        }
    }

    async fn on_close(&self, socket: &Socket) {
        if let Some(connection) = self.lock().remove(&socket.id()) {
            connection.stop();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rainier_framework::websocket::Outbound;
    use tokio::sync::mpsc;

    fn socket() -> (Socket, mpsc::UnboundedReceiver<Outbound>) {
        let (tx, rx) = mpsc::unbounded_channel();
        (
            Socket::new(SocketId::next(), "/ws/live", Vec::new(), tx),
            rx,
        )
    }

    /// The next frame the socket was asked to send, parsed.
    async fn next(rx: &mut mpsc::UnboundedReceiver<Outbound>) -> serde_json::Value {
        let outbound = tokio::time::timeout(Duration::from_secs(2), rx.recv())
            .await
            .expect("a frame within two seconds")
            .expect("the socket is still open");
        match outbound {
            Outbound::Send(message) => {
                serde_json::from_str(message.as_text().expect("a text frame")).expect("JSON")
            }
            Outbound::Close(reason) => panic!("closed: {reason:?}"),
        }
    }

    const TOKEN: &str = "s3cret";

    /// Connect and present the token, as the admin interface does.
    async fn connect(handler: &LiveSocket, socket: &Socket) {
        handler.on_connect(socket).await.unwrap();
        handler
            .on_message(socket, Message::text(format!("auth {TOKEN}")))
            .await
            .unwrap();
    }

    fn request() -> rainier_framework::http::Request {
        rainier_framework::http::Request::builder()
            .uri("/ws/live")
            .build()
    }

    #[tokio::test]
    async fn nothing_is_sent_to_a_connection_that_has_not_presented_the_token() {
        let feed = LiveFeed::new();
        let handler = LiveSocket::new(feed.clone(), TOKEN);
        let (socket, mut rx) = socket();

        handler.on_connect(&socket).await.unwrap();
        assert_eq!(feed.watchers(), 0, "not even subscribed");

        feed.publish(|| LiveUpdate::HostForgotten {
            mac: "18:66:da:11:22:33".into(),
        });
        tokio::task::yield_now().await;
        assert!(rx.try_recv().is_err(), "no greeting and no change");
    }

    #[tokio::test]
    async fn a_wrong_token_closes_the_connection_without_a_word() {
        for attempt in ["auth nope", "auth ", "ping", "s3cret", "AUTH s3cret"] {
            let feed = LiveFeed::new();
            let handler = LiveSocket::new(feed.clone(), TOKEN);
            let (socket, mut rx) = socket();
            handler.on_connect(&socket).await.unwrap();

            handler
                .on_message(&socket, Message::text(attempt))
                .await
                .unwrap();

            let outbound = rx.try_recv().expect("closed at once");
            assert!(
                matches!(outbound, Outbound::Close(_)),
                "`{attempt}`: {outbound:?}"
            );
            assert_eq!(feed.watchers(), 0, "`{attempt}`");
        }
    }

    #[tokio::test(start_paused = true)]
    async fn a_connection_that_never_presents_the_token_is_closed() {
        let handler = LiveSocket::new(LiveFeed::new(), TOKEN);
        let (socket, mut rx) = socket();
        handler.on_connect(&socket).await.unwrap();
        // Let the deadline start its clock before the clock is moved.
        tokio::task::yield_now().await;

        tokio::time::advance(AUTH_WITHIN + Duration::from_secs(1)).await;

        let outbound = tokio::time::timeout(Duration::from_secs(1), rx.recv())
            .await
            .unwrap()
            .unwrap();
        assert!(matches!(outbound, Outbound::Close(_)), "{outbound:?}");
    }

    #[tokio::test(start_paused = true)]
    async fn a_connection_that_presented_the_token_is_not_closed_by_the_deadline() {
        let handler = LiveSocket::new(LiveFeed::new(), TOKEN);
        let (socket, mut rx) = socket();
        connect(&handler, &socket).await;
        assert_eq!(next(&mut rx).await["type"], "hello");

        tokio::time::advance(AUTH_WITHIN + Duration::from_secs(1)).await;
        tokio::task::yield_now().await;
        assert!(rx.try_recv().is_err(), "still open, nothing more said");
    }

    #[test]
    fn with_no_token_configured_the_upgrade_is_refused() {
        // Closed, like the API: there is nothing a client could present.
        for unset in ["", "   "] {
            assert!(!LiveSocket::new(LiveFeed::new(), unset).authorize(&request()));
        }
        assert!(LiveSocket::new(LiveFeed::new(), TOKEN).authorize(&request()));
    }

    #[tokio::test]
    async fn a_browser_is_greeted_and_then_hears_every_change() {
        let feed = LiveFeed::new();
        let handler = LiveSocket::new(feed.clone(), TOKEN);
        let (socket, mut rx) = socket();

        connect(&handler, &socket).await;
        assert_eq!(next(&mut rx).await["type"], "hello");

        feed.publish(|| LiveUpdate::HostForgotten {
            mac: "18:66:da:11:22:33".into(),
        });
        let heard = next(&mut rx).await;
        assert_eq!(heard["type"], "host.forgotten");
        assert_eq!(heard["data"]["mac"], "18:66:da:11:22:33");
    }

    #[tokio::test]
    async fn one_change_reaches_every_open_screen() {
        let feed = LiveFeed::new();
        let handler = LiveSocket::new(feed.clone(), TOKEN);
        let (first, mut first_rx) = socket();
        let (second, mut second_rx) = socket();

        connect(&handler, &first).await;
        connect(&handler, &second).await;
        assert_eq!(handler.connections(), 2);
        next(&mut first_rx).await;
        next(&mut second_rx).await;

        feed.publish(|| LiveUpdate::Config {
            changed: vec!["SERVER_PORT".into()],
        });
        assert_eq!(next(&mut first_rx).await["type"], "config");
        assert_eq!(next(&mut second_rx).await["type"], "config");
    }

    #[tokio::test]
    async fn a_heartbeat_is_answered_and_anything_else_is_ignored() {
        let handler = LiveSocket::new(LiveFeed::new(), TOKEN);
        let (socket, mut rx) = socket();
        connect(&handler, &socket).await;
        next(&mut rx).await;

        handler
            .on_message(&socket, Message::text("DELETE everything"))
            .await
            .unwrap();
        handler
            .on_message(&socket, Message::text("ping"))
            .await
            .unwrap();
        assert_eq!(
            next(&mut rx).await["type"],
            "pong",
            "the first thing back is the pong"
        );
    }

    #[tokio::test]
    async fn a_closed_socket_stops_listening() {
        // The forwarder is stopped by `on_close`, not left to discover the
        // socket is gone on a send that, on a quiet network, never comes.
        let feed = LiveFeed::new();
        let handler = LiveSocket::new(feed.clone(), TOKEN);
        let (socket, _rx) = socket();

        connect(&handler, &socket).await;
        assert_eq!(feed.watchers(), 1);

        handler.on_close(&socket).await;
        assert_eq!(handler.connections(), 0);

        // Aborting is asynchronous; the receiver is dropped once the task
        // is next polled.
        for _ in 0..50 {
            if feed.watchers() == 0 {
                break;
            }
            tokio::task::yield_now().await;
        }
        assert_eq!(
            feed.watchers(),
            0,
            "nothing is still subscribed for a closed socket"
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_browser_that_goes_silent_is_disconnected() {
        let handler = LiveSocket::new(LiveFeed::new(), TOKEN);
        let (socket, mut rx) = socket();
        connect(&handler, &socket).await;
        next(&mut rx).await;

        // The silence is measured on the wall clock, so it is aged directly
        // rather than waited for.
        if let Some(Connection::Watching { heard, .. }) = handler.lock().get(&socket.id()) {
            heard.store(
                Utc::now().timestamp() - SILENCE.as_secs() as i64 - 1,
                Ordering::Relaxed,
            );
        }
        tokio::time::advance(CHECK_EVERY * 2).await;

        let outbound = tokio::time::timeout(Duration::from_secs(1), rx.recv())
            .await
            .unwrap()
            .unwrap();
        assert!(matches!(outbound, Outbound::Close(_)), "{outbound:?}");
    }
}
