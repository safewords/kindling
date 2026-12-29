//! What a browser can hold open.
//!
//! One socket, and it only listens. Declared apart from `web.rs` and `api.rs`
//! because it is not a route the router sees: an upgrade is taken off the
//! accept loop before routing, so none of the middleware in `kernel.rs`
//! applies to it. The socket therefore checks the API token itself — see
//! `sockets/live.rs` — and that is the thing to remember before adding
//! another one here.

use rainier_framework::prelude::*;

use crate::app::http::sockets::LiveSocket;
use crate::app::services::LiveFeed;

#[must_use]
pub fn routes(feed: LiveFeed, token: String) -> WebSocketRoutes {
    WebSocketRoutes::new().add("/ws/live", LiveSocket::new(feed, token))
}
