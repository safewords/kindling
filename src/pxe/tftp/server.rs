//! A read-only TFTP server, which is all a network boot server needs.
//!
//! There is no write support and no way to add any. TFTP has no
//! authentication of any kind, so a writable TFTP server on a boot network is
//! a way for anything on that network to replace the boot loader every machine
//! is about to execute. Read requests are served; write requests get an error
//! naming the file, which is the useful half of the answer.
//!
//! Every transfer gets its own socket, as RFC 1350 requires: the server's
//! well-known port only ever carries the first packet of a conversation, and
//! the rest happens between two ephemeral ports.
//!
//! A few names are *generated* rather than read from the root — see
//! [`TftpServer::with_generated`]. `autoexec.ipxe` is the one that matters:
//! stock iPXE asks the server it was loaded from for it before anything else,
//! and this server answers with a script that chains to its own HTTP address.
//! It is produced from the running configuration, so it cannot be forgotten,
//! cannot point at an old address, and a file of the same name in the root is
//! ignored.

use std::collections::{BTreeMap, HashMap};
use std::net::{IpAddr, SocketAddr};
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio::net::UdpSocket;

use super::packet::{self, ErrorCode, Packet, ReadRequest, DEFAULT_BLOCK_SIZE};

/// How a transfer ended, for the boot log.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ReadOutcome {
    Served {
        bytes: u64,
    },
    NotFound,
    /// The path pointed outside the root, or the mode was not `octet`.
    Denied(&'static str),
    Failed(String),
}

/// What the application wants to know about.
#[async_trait::async_trait]
pub trait TftpEvents: Send + Sync + 'static {
    async fn read(&self, filename: String, peer: SocketAddr, outcome: ReadOutcome);
}

/// An observer that does nothing, for tests and for a server with no inventory.
pub struct NoEvents;

#[async_trait::async_trait]
impl TftpEvents for NoEvents {
    async fn read(&self, _filename: String, _peer: SocketAddr, _outcome: ReadOutcome) {}
}

/// The bounds a client may negotiate within.
#[derive(Debug, Clone, Copy)]
pub struct Limits {
    /// The largest block a client may ask for.
    ///
    /// 1468 keeps a 1500-byte Ethernet frame intact: 1500 less 20 bytes of IP,
    /// 8 of UDP and 4 of TFTP header. Going above it fragments every packet,
    /// which on the kind of switch a boot network runs on is slower than the
    /// smaller block would have been.
    pub max_block_size: u16,
    /// The most blocks that may be in flight before an acknowledgement
    /// (RFC 7440). This is the difference between a 300MB image taking two
    /// minutes and taking twenty.
    pub max_window_size: u16,
    pub timeout: Duration,
    pub retries: u32,
    /// The most transfers in progress at once, from every client together.
    ///
    /// TFTP has no handshake before the server commits a socket, a buffer and
    /// an open file to a request, so without a ceiling a stream of forged
    /// read requests is a stream of those. A request over the limit is
    /// dropped; a real client retransmits it.
    pub max_transfers: usize,
    /// The most transfers in progress at once from one address. A machine
    /// fetches one file at a time, so this only has to leave room for a
    /// client that retransmitted a request it had not yet had an answer to.
    pub max_transfers_per_client: usize,
}

/// The longest retransmission timeout a client may negotiate (RFC 2349 allows
/// up to 255 seconds). Multiplied by the retries, the timeout is how long an
/// abandoned transfer keeps its socket, so it is not the client's to stretch.
pub const MAX_NEGOTIATED_TIMEOUT: u64 = 10;

impl Default for Limits {
    fn default() -> Self {
        Self {
            max_block_size: 1468,
            max_window_size: 16,
            timeout: Duration::from_secs(3),
            retries: 5,
            max_transfers: 256,
            max_transfers_per_client: 16,
        }
    }
}

pub struct TftpServer {
    root: PathBuf,
    events: Arc<dyn TftpEvents>,
    limits: Limits,
    /// Files answered from memory, by lower-cased name without a leading `/`.
    generated: BTreeMap<String, Arc<Vec<u8>>>,
}

impl TftpServer {
    pub fn new(root: impl Into<PathBuf>, events: Arc<dyn TftpEvents>) -> Self {
        Self {
            root: root.into(),
            events,
            limits: Limits::default(),
            generated: BTreeMap::new(),
        }
    }

    /// Answer `name` with these bytes instead of a file from the root.
    ///
    /// Matched without regard to case or a leading `/`, the way firmware and
    /// iPXE spell names. A file of the same name in the root is not served.
    #[must_use = "this returns a configured server rather than configuring in place"]
    pub fn with_generated(mut self, name: &str, bytes: impl Into<Vec<u8>>) -> Self {
        self.generated
            .insert(generated_key(name), Arc::new(bytes.into()));
        self
    }

    /// Whether `name` is answered from memory.
    pub fn is_generated(&self, name: &str) -> bool {
        self.generated.contains_key(&generated_key(name))
    }

    #[must_use = "this returns a configured server rather than configuring in place"]
    pub fn with_limits(mut self, limits: Limits) -> Self {
        self.limits = limits;
        self
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Take the port, without serving on it yet.
    ///
    /// Separate from [`Bound::serve`] so a server with several listeners can
    /// discover that one of them cannot bind *before* any of them start
    /// answering. Half a boot server is worse than none: a machine offered a
    /// file by a listener that came up, which then cannot fetch it from one
    /// that did not, hangs with no message.
    pub async fn bind(self, address: SocketAddr) -> std::io::Result<Bound> {
        let socket = UdpSocket::bind(address).await.map_err(|e| {
            std::io::Error::new(
                e.kind(),
                format!(
                    "could not bind {address} for TFTP: {e}. Port 69 needs root (or \
                     CAP_NET_BIND_SERVICE); on Windows, an elevated prompt."
                ),
            )
        })?;

        Ok(Bound {
            admission: Admission::new(
                self.limits.max_transfers,
                self.limits.max_transfers_per_client,
            ),
            server: Arc::new(self),
            socket,
        })
    }

    /// Bind and serve until the process stops.
    pub async fn run(self, bind: SocketAddr) -> std::io::Result<()> {
        self.bind(bind).await?.serve().await
    }

    async fn dispatch(self: Arc<Self>, datagram: &[u8], peer: SocketAddr) {
        match packet::decode(datagram) {
            Ok(Packet::Read(request)) => self.serve(request, peer).await,
            Ok(Packet::Write { filename }) => {
                tracing::warn!(%peer, filename, "refused a TFTP write: this server is read-only");
                self.events
                    .read(
                        filename,
                        peer,
                        ReadOutcome::Denied("this TFTP server is read-only"),
                    )
                    .await;
                let _ = reply_error(
                    peer,
                    ErrorCode::AccessViolation,
                    "this TFTP server is read-only",
                )
                .await;
            }
            Ok(_) => {
                // A DATA or ACK arriving at the well-known port belongs to a
                // transfer that has already moved to its own socket, or to no
                // transfer at all.
                tracing::trace!(%peer, "ignoring a stray TFTP packet on the listening port");
            }
            Err(e) => tracing::debug!(%peer, error = %e, "ignoring a datagram that is not TFTP"),
        }
    }

    async fn serve(&self, request: ReadRequest, peer: SocketAddr) {
        let filename = packet::normalise_filename(&request.filename);

        if !request.is_octet() {
            // `netascii` would line-ending-convert a kernel image into
            // something that does not boot, silently. Refusing is kinder.
            self.events
                .read(
                    filename,
                    peer,
                    ReadOutcome::Denied("only `octet` mode is served"),
                )
                .await;
            let _ = reply_error(
                peer,
                ErrorCode::IllegalOperation,
                "only `octet` mode is served",
            )
            .await;
            return;
        }

        let source = if let Some(bytes) = self.generated.get(&generated_key(&filename)) {
            Ok(Source::Memory(Arc::clone(bytes)))
        } else {
            let Some(path) = resolve(&self.root, &filename) else {
                tracing::warn!(%peer, filename, "refused a TFTP path that left the root");
                self.events
                    .read(
                        filename,
                        peer,
                        ReadOutcome::Denied("that path is outside the TFTP root"),
                    )
                    .await;
                let _ = reply_error(
                    peer,
                    ErrorCode::AccessViolation,
                    "that path is outside the root",
                )
                .await;
                return;
            };
            Source::open(&path).await
        };

        let shown_path = || match &source {
            Ok(Source::Memory(_)) => "(generated)".to_string(),
            _ => resolve(&self.root, &filename)
                .map(|p| p.display().to_string())
                .unwrap_or_default(),
        };
        let path_for_log = shown_path();

        let outcome = match source {
            Ok(source) => self.transfer(source, &request, peer).await,
            Err(e) => Err(e),
        };
        match outcome {
            Ok(bytes) => {
                tracing::info!(%peer, filename, bytes, "served over TFTP");
                self.events
                    .read(filename, peer, ReadOutcome::Served { bytes })
                    .await;
            }
            Err(TransferError::NotFound) => {
                tracing::info!(%peer, filename, path = %path_for_log, "TFTP file not found");
                self.events
                    .read(filename.clone(), peer, ReadOutcome::NotFound)
                    .await;
                let _ = reply_error(
                    peer,
                    ErrorCode::FileNotFound,
                    &format!("no such file: {filename}"),
                )
                .await;
            }
            Err(TransferError::Io(e)) => {
                tracing::warn!(%peer, filename, error = %e, "TFTP transfer failed");
                self.events
                    .read(filename, peer, ReadOutcome::Failed(e.to_string()))
                    .await;
            }
            Err(TransferError::Timeout) => {
                tracing::info!(%peer, filename, "TFTP transfer timed out");
                self.events
                    .read(filename, peer, ReadOutcome::Failed("timed out".to_string()))
                    .await;
            }
            Err(TransferError::Aborted(why)) => {
                tracing::info!(%peer, filename, why, "TFTP transfer abandoned");
                self.events
                    .read(filename, peer, ReadOutcome::Failed(why))
                    .await;
            }
        }
    }

    /// One file, on its own socket.
    async fn transfer(
        &self,
        mut source: Source,
        request: &ReadRequest,
        peer: SocketAddr,
    ) -> Result<u64, TransferError> {
        let size = source.size().await.map_err(TransferError::Io)?;

        // RFC 1350: the transfer moves to a fresh port immediately. Connecting
        // it means a packet from anywhere else is dropped by the kernel rather
        // than mistaken for the client's.
        let socket = UdpSocket::bind(bind_any(peer))
            .await
            .map_err(TransferError::Io)?;
        socket.connect(peer).await.map_err(TransferError::Io)?;

        let (granted, block_size, window_size, timeout) = self.negotiate(request, size);

        if !granted.is_empty() {
            socket
                .send(&packet::oack(&granted))
                .await
                .map_err(TransferError::Io)?;
            // The client acknowledges an OACK with block 0, and only then does
            // the data start. Sending block 1 first would be a server that
            // negotiated and then ignored the answer.
            wait_for_ack(&socket, 0, timeout, self.retries()).await?;
        }

        // A file whose length is an exact multiple of the block size needs a
        // final *empty* block, because "short block" is how TFTP says "that
        // was the last one". This is the integer division that gets that
        // right for every length including zero.
        let total_blocks = size / block_size as u64 + 1;

        let mut base: u64 = 0; // the first block not yet acknowledged
        let mut sent: u64 = 0; // the first block not yet sent
        let mut retries = 0u32;
        let mut buffer = vec![0u8; block_size as usize];

        while base < total_blocks {
            while sent < total_blocks && sent - base < window_size as u64 {
                let payload = source
                    .block(sent, block_size, &mut buffer)
                    .await
                    .map_err(TransferError::Io)?;
                socket
                    .send(&packet::data(block_number(sent), payload))
                    .await
                    .map_err(TransferError::Io)?;
                sent += 1;
            }

            match recv_packet(&socket, timeout).await {
                Ok(Some(Packet::Ack { block })) => {
                    match acknowledged_index(block, base, sent) {
                        Some(index) => {
                            base = index + 1;
                            retries = 0;
                        }
                        // An acknowledgement for something outside the window
                        // is a duplicate of one already handled. Ignoring it
                        // is what stops the "Sorcerer's Apprentice" bug, where
                        // each side answers the other's retransmission
                        // forever.
                        None => continue,
                    }
                }
                Ok(Some(Packet::Error { code, message })) => {
                    return Err(TransferError::Aborted(format!(
                        "the client sent error {code}: {message}"
                    )))
                }
                Ok(Some(_)) | Ok(None) => continue,
                Err(TransferError::Timeout) => {
                    retries += 1;
                    if retries > self.limits.retries {
                        return Err(TransferError::Aborted(
                            "the client stopped acknowledging".to_string(),
                        ));
                    }
                    // Rewind to the first unacknowledged block. Everything
                    // after it is resent, because the window's contents are
                    // exactly what may have been lost.
                    sent = base;
                }
                Err(e) => return Err(e),
            }
        }

        Ok(size)
    }

    fn retries(&self) -> u32 {
        self.limits.retries
    }

    /// Answer the options this server is willing to honour, and only those.
    ///
    /// An option acknowledged is an option that must then be obeyed exactly,
    /// so anything out of range is granted at the clamped value rather than
    /// echoed back — a client asking for a 64KB block and being told "yes"
    /// would wait for packets that never fit on the wire.
    fn negotiate(
        &self,
        request: &ReadRequest,
        size: u64,
    ) -> (BTreeMap<String, String>, u16, u16, Duration) {
        let mut granted = BTreeMap::new();

        let block_size = match request.option_u64("blksize") {
            Some(asked) => {
                let granted_size = (asked.clamp(8, self.limits.max_block_size as u64)) as u16;
                granted.insert("blksize".to_string(), granted_size.to_string());
                granted_size
            }
            None => DEFAULT_BLOCK_SIZE,
        };

        // `tsize` with a zero value means "tell me how big it is", which is
        // how iPXE draws a progress bar.
        if request.options.contains_key("tsize") {
            granted.insert("tsize".to_string(), size.to_string());
        }

        let timeout = match request.option_u64("timeout") {
            Some(seconds) => {
                let seconds = seconds.clamp(1, MAX_NEGOTIATED_TIMEOUT);
                granted.insert("timeout".to_string(), seconds.to_string());
                Duration::from_secs(seconds)
            }
            None => self.limits.timeout,
        };

        let window_size = match request.option_u64("windowsize") {
            Some(asked) => {
                let granted_window = (asked.clamp(1, self.limits.max_window_size as u64)) as u16;
                granted.insert("windowsize".to_string(), granted_window.to_string());
                granted_window
            }
            None => 1,
        };

        (granted, block_size, window_size, timeout)
    }
}

/// A TFTP server holding its port.
pub struct Bound {
    server: Arc<TftpServer>,
    socket: UdpSocket,
    admission: Admission,
}

/// How many transfers are in progress, in total and per client address.
///
/// Checked in the receive loop, before anything is spawned: the point is that
/// a datagram over the limit costs nothing but the read that received it.
#[derive(Clone)]
struct Admission {
    total: Arc<tokio::sync::Semaphore>,
    per_client: usize,
    clients: Arc<std::sync::Mutex<HashMap<IpAddr, usize>>>,
}

/// Why a request was not admitted.
#[derive(Debug, PartialEq, Eq)]
enum Refused {
    ServerFull,
    ClientFull,
}

/// A place in the count, given back when the transfer ends however it ends.
struct Admitted {
    _total: tokio::sync::OwnedSemaphorePermit,
    clients: Arc<std::sync::Mutex<HashMap<IpAddr, usize>>>,
    client: IpAddr,
}

impl Admission {
    fn new(total: usize, per_client: usize) -> Self {
        Self {
            total: Arc::new(tokio::sync::Semaphore::new(total.max(1))),
            per_client: per_client.max(1),
            clients: Arc::new(std::sync::Mutex::new(HashMap::new())),
        }
    }

    fn admit(&self, client: IpAddr) -> Result<Admitted, Refused> {
        let total = Arc::clone(&self.total)
            .try_acquire_owned()
            .map_err(|_| Refused::ServerFull)?;

        let mut clients = self.clients.lock().unwrap_or_else(|e| e.into_inner());
        let held = clients.entry(client).or_insert(0);
        if *held >= self.per_client {
            return Err(Refused::ClientFull);
        }
        *held += 1;

        Ok(Admitted {
            _total: total,
            clients: Arc::clone(&self.clients),
            client,
        })
    }
}

impl Drop for Admitted {
    fn drop(&mut self) {
        let mut clients = self.clients.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(held) = clients.get_mut(&self.client) {
            *held -= 1;
            if *held == 0 {
                clients.remove(&self.client);
            }
        }
    }
}

impl Bound {
    /// The address actually bound — how a test finds an ephemeral port, and
    /// how a log line reports what port 0 became.
    pub fn local_addr(&self) -> std::io::Result<SocketAddr> {
        self.socket.local_addr()
    }

    pub async fn serve(self) -> std::io::Result<()> {
        tracing::info!(
            address = %self.socket.local_addr().map(|a| a.to_string()).unwrap_or_default(),
            root = %self.server.root.display(),
            "TFTP listening (read-only)"
        );

        let mut buffer = vec![0u8; 2048];

        loop {
            let (length, peer) = match self.socket.recv_from(&mut buffer).await {
                Ok(received) => received,
                Err(e) => {
                    tracing::warn!(error = %e, "TFTP recv failed; continuing");
                    continue;
                }
            };

            // Before the copy and the spawn, so a request over the limit
            // costs this read and nothing else. Not answered: a real client
            // retransmits, and an error packet would be one more thing a
            // forged source address could be made to receive.
            let admitted = match self.admission.admit(peer.ip()) {
                Ok(admitted) => admitted,
                Err(Refused::ServerFull) => {
                    tracing::warn!(
                        %peer,
                        limit = self.server.limits.max_transfers,
                        "TFTP is at its limit of transfers in progress; dropped a request"
                    );
                    continue;
                }
                Err(Refused::ClientFull) => {
                    tracing::debug!(
                        %peer,
                        limit = self.server.limits.max_transfers_per_client,
                        "this client is at its limit of TFTP transfers in progress; dropped a \
                         request"
                    );
                    continue;
                }
            };

            let datagram = buffer[..length].to_vec();
            let server = Arc::clone(&self.server);
            tokio::spawn(async move {
                server.dispatch(&datagram, peer).await;
                drop(admitted);
            });
        }
    }
}

#[derive(Debug)]
enum TransferError {
    NotFound,
    Io(std::io::Error),
    /// The client stopped answering. Its own variant rather than an `Aborted`
    /// carrying the word, because the retransmit loop branches on it.
    Timeout,
    Aborted(String),
}

/// Block numbers start at 1 and wrap through zero, which is what makes a file
/// larger than 32MB transferable at the default block size.
fn block_number(index: u64) -> u16 {
    ((index + 1) % 65536) as u16
}

/// Which in-flight block an acknowledgement refers to.
///
/// Block numbers wrap, so the number alone is ambiguous; the window is what
/// disambiguates it. Anything outside the window is a duplicate.
fn acknowledged_index(block: u16, base: u64, sent: u64) -> Option<u64> {
    (base..sent).find(|index| block_number(*index) == block)
}

/// What a transfer reads from: a file in the root, or bytes generated here.
enum Source {
    File(tokio::fs::File),
    Memory(Arc<Vec<u8>>),
}

impl Source {
    async fn open(path: &Path) -> Result<Self, TransferError> {
        match tokio::fs::File::open(path).await {
            Ok(file) => Ok(Source::File(file)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Err(TransferError::NotFound),
            Err(e) => Err(TransferError::Io(e)),
        }
    }

    async fn size(&self) -> std::io::Result<u64> {
        match self {
            Source::File(file) => Ok(file.metadata().await?.len()),
            Source::Memory(bytes) => Ok(bytes.len() as u64),
        }
    }

    async fn block<'a>(
        &mut self,
        index: u64,
        block_size: u16,
        buffer: &'a mut [u8],
    ) -> std::io::Result<&'a [u8]> {
        let offset = index * block_size as u64;
        match self {
            Source::File(file) => {
                file.seek(std::io::SeekFrom::Start(offset)).await?;
                let mut filled = 0usize;
                while filled < buffer.len() {
                    match file.read(&mut buffer[filled..]).await? {
                        0 => break,
                        read => filled += read,
                    }
                }
                Ok(&buffer[..filled])
            }
            Source::Memory(bytes) => {
                let start = (offset as usize).min(bytes.len());
                let end = (start + buffer.len()).min(bytes.len());
                let length = end - start;
                buffer[..length].copy_from_slice(&bytes[start..end]);
                Ok(&buffer[..length])
            }
        }
    }
}

/// How a generated name is looked up: case and a leading `/` do not matter.
fn generated_key(name: &str) -> String {
    name.trim_start_matches(['/', '\\']).to_ascii_lowercase()
}

async fn recv_packet(
    socket: &UdpSocket,
    timeout: Duration,
) -> Result<Option<Packet>, TransferError> {
    let mut buffer = [0u8; 1024];
    match tokio::time::timeout(timeout, socket.recv(&mut buffer)).await {
        Err(_) => Err(TransferError::Timeout),
        Ok(Err(e)) => Err(TransferError::Io(e)),
        Ok(Ok(length)) => Ok(packet::decode(&buffer[..length]).ok()),
    }
}

async fn wait_for_ack(
    socket: &UdpSocket,
    block: u16,
    timeout: Duration,
    retries: u32,
) -> Result<(), TransferError> {
    for _ in 0..=retries {
        match recv_packet(socket, timeout).await {
            Ok(Some(Packet::Ack { block: acked })) if acked == block => return Ok(()),
            Ok(_) => continue,
            Err(TransferError::Timeout) => continue,
            Err(e) => return Err(e),
        }
    }
    Err(TransferError::Aborted(
        "the client never acknowledged the negotiated options".to_string(),
    ))
}

/// Errors are sent from a throwaway socket, because the transfer's own socket
/// may not exist yet — the refusal happens before the file is even opened.
async fn reply_error(peer: SocketAddr, code: ErrorCode, message: &str) -> std::io::Result<()> {
    let socket = UdpSocket::bind(bind_any(peer)).await?;
    socket.send_to(&packet::error(code, message), peer).await?;
    Ok(())
}

fn bind_any(peer: SocketAddr) -> SocketAddr {
    match peer {
        SocketAddr::V4(_) => "0.0.0.0:0".parse().expect("a literal address"),
        SocketAddr::V6(_) => "[::]:0".parse().expect("a literal address"),
    }
}

/// Turn a requested name into a path inside the root, or nothing.
///
/// Traversal is refused by construction: only ordinary path components are
/// kept, and a component beginning with `.` — which covers `..`, `.git` and
/// every dotfile — ends the walk. The caller still gets a path that may not
/// exist; that is the next check, and it is a different answer.
pub fn resolve(root: &Path, filename: &str) -> Option<PathBuf> {
    let filename = packet::normalise_filename(filename);
    if filename.is_empty() {
        return None;
    }

    let mut safe = PathBuf::new();
    for component in Path::new(&filename).components() {
        match component {
            Component::Normal(part) => {
                let part = part.to_str()?;
                if part.starts_with('.') || is_drive_letter(part) {
                    return None;
                }
                safe.push(part);
            }
            // An absolute path, a drive letter, a `..` or a `.` — none of them
            // can appear in a name that means a file under the root.
            Component::ParentDir
            | Component::RootDir
            | Component::Prefix(_)
            | Component::CurDir => return None,
        }
    }

    if safe.as_os_str().is_empty() {
        return None;
    }
    Some(root.join(safe))
}

/// `C:` or `C:file`. Windows parses it as a drive prefix, which the match
/// above refuses; everywhere else it is an ordinary component, so the same
/// name is refused on every platform rather than meaning a different file
/// depending on where the server runs.
fn is_drive_letter(part: &str) -> bool {
    let bytes = part.as_bytes();
    bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':'
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_path_inside_the_root_resolves() {
        let root = Path::new("/srv/tftp");
        assert_eq!(
            resolve(root, "ipxe/undionly.kpxe"),
            Some(
                PathBuf::from("/srv/tftp")
                    .join("ipxe")
                    .join("undionly.kpxe")
            )
        );
    }

    #[test]
    fn traversal_is_refused_however_it_is_spelled() {
        // The one that matters. A TFTP server on a boot network is reachable
        // by anything that can send a UDP packet.
        let root = Path::new("/srv/tftp");
        for attempt in [
            "../etc/shadow",
            "ipxe/../../etc/shadow",
            "/../etc/shadow",
            "\\..\\..\\windows\\system32\\config\\sam",
            "./secret",
            ".env",
            "ipxe/.ssh/id_rsa",
            "",
        ] {
            assert_eq!(
                resolve(root, attempt),
                None,
                "`{attempt}` should be refused"
            );
        }
    }

    #[test]
    fn a_leading_slash_means_the_root_rather_than_the_filesystem() {
        // Firmware writes `/ipxe.efi` and means "the file this server serves",
        // not `/ipxe.efi` on the server's disk. Stripping the slash is what
        // every TFTP server does; what would be wrong is letting the name
        // escape afterwards, which the traversal test above covers.
        let root = Path::new("/srv/tftp");
        assert_eq!(resolve(root, "/ipxe.efi"), Some(root.join("ipxe.efi")));
        assert_eq!(
            resolve(root, "/etc/shadow"),
            Some(root.join("etc").join("shadow"))
        );
    }

    #[test]
    fn a_windows_drive_letter_is_not_a_relative_path() {
        // On Windows, `C:file` is a path relative to the current directory of
        // drive C — which is not under the root, and `join` would not make it
        // so.
        assert_eq!(
            resolve(Path::new("/srv/tftp"), "C:/windows/system32/config/sam"),
            None
        );
    }

    #[test]
    fn block_numbers_start_at_one_and_wrap_through_zero() {
        // Without the wrap, no file over 32MB transfers at the default block
        // size.
        assert_eq!(block_number(0), 1);
        assert_eq!(block_number(65534), 65535);
        assert_eq!(block_number(65535), 0);
        assert_eq!(block_number(65536), 1);
    }

    #[test]
    fn an_acknowledgement_is_matched_to_the_window_it_belongs_to() {
        // The number alone is ambiguous once it has wrapped; the window is
        // what resolves it.
        assert_eq!(acknowledged_index(1, 0, 4), Some(0));
        assert_eq!(acknowledged_index(4, 0, 4), Some(3));
        assert_eq!(
            acknowledged_index(9, 0, 4),
            None,
            "outside the window: a duplicate"
        );

        // Across the wrap.
        assert_eq!(acknowledged_index(0, 65534, 65538), Some(65535));
        assert_eq!(acknowledged_index(1, 65534, 65538), Some(65536));
    }

    #[test]
    fn a_file_that_is_an_exact_multiple_of_the_block_size_gets_a_final_empty_block() {
        // The subtlest bug in TFTP: without the extra block the client waits
        // forever for a short one that never comes.
        let blocks = |size: u64, block: u64| size / block + 1;
        assert_eq!(blocks(0, 512), 1, "an empty file is one empty block");
        assert_eq!(blocks(100, 512), 1);
        assert_eq!(
            blocks(512, 512),
            2,
            "the second one is empty and ends the transfer"
        );
        assert_eq!(blocks(1024, 512), 3);
        assert_eq!(blocks(513, 512), 2);
    }

    fn request(options: &[(&str, &str)]) -> ReadRequest {
        ReadRequest {
            filename: "ipxe.efi".into(),
            mode: "octet".into(),
            options: options
                .iter()
                .map(|(name, value)| (name.to_string(), value.to_string()))
                .collect(),
        }
    }

    fn server() -> TftpServer {
        TftpServer::new("/srv/tftp", Arc::new(NoEvents))
    }

    #[test]
    fn asking_for_nothing_negotiates_nothing() {
        let (granted, block, window, _) = server().negotiate(&request(&[]), 1000);
        assert!(granted.is_empty(), "no OACK is sent at all");
        assert_eq!(block, DEFAULT_BLOCK_SIZE);
        assert_eq!(window, 1);
    }

    #[test]
    fn a_block_size_beyond_the_frame_is_granted_at_the_value_that_fits() {
        // Echoing 65464 back would be a promise to send packets that fragment
        // on every switch between here and the client.
        let (granted, block, _, _) = server().negotiate(&request(&[("blksize", "65464")]), 1000);
        assert_eq!(granted.get("blksize").map(String::as_str), Some("1468"));
        assert_eq!(block, 1468);
    }

    #[test]
    fn a_tiny_block_size_is_floored_rather_than_accepted() {
        let (granted, block, _, _) = server().negotiate(&request(&[("blksize", "1")]), 1000);
        assert_eq!(granted.get("blksize").map(String::as_str), Some("8"));
        assert_eq!(block, 8);
    }

    #[test]
    fn tsize_is_answered_with_the_size_so_the_client_can_draw_a_progress_bar() {
        let (granted, _, _, _) = server().negotiate(&request(&[("tsize", "0")]), 1_048_576);
        assert_eq!(granted.get("tsize").map(String::as_str), Some("1048576"));
    }

    #[test]
    fn a_window_is_granted_within_the_limit() {
        let (granted, _, window, _) = server().negotiate(&request(&[("windowsize", "8")]), 1000);
        assert_eq!(window, 8);
        assert_eq!(granted.get("windowsize").map(String::as_str), Some("8"));

        let (granted, _, window, _) = server().negotiate(&request(&[("windowsize", "999")]), 1000);
        assert_eq!(window, 16, "clamped to what this server will do");
        assert_eq!(granted.get("windowsize").map(String::as_str), Some("16"));
    }

    #[test]
    fn a_timeout_is_clamped_to_what_this_server_will_wait() {
        let (granted, _, _, timeout) = server().negotiate(&request(&[("timeout", "0")]), 1000);
        assert_eq!(timeout, Duration::from_secs(1));
        assert_eq!(granted.get("timeout").map(String::as_str), Some("1"));

        // The option allows 255 seconds. Times the retries, that is a socket
        // and an open file held for twenty-five minutes by one datagram.
        for asked in ["255", "9000"] {
            let (granted, _, _, timeout) =
                server().negotiate(&request(&[("timeout", asked)]), 1000);
            assert_eq!(timeout, Duration::from_secs(10), "{asked}");
            assert_eq!(granted.get("timeout").map(String::as_str), Some("10"));
        }
    }

    #[test]
    fn transfers_are_counted_per_client_and_in_total_and_given_back() {
        let ip = |last: u8| IpAddr::from([10, 0, 0, last]);
        let admission = Admission::new(3, 2);

        let first = admission.admit(ip(1)).expect("room");
        let _second = admission.admit(ip(1)).expect("room");
        assert_eq!(admission.admit(ip(1)).err(), Some(Refused::ClientFull));

        // Another client is not held back by the first one's share…
        let _third = admission.admit(ip(2)).expect("room");
        // …until the server as a whole is full.
        assert_eq!(admission.admit(ip(3)).err(), Some(Refused::ServerFull));

        // A transfer that ends gives its place back, to both counts.
        drop(first);
        let _again = admission.admit(ip(1)).expect("room again");
        assert_eq!(admission.admit(ip(3)).err(), Some(Refused::ServerFull));
    }

    #[test]
    fn a_client_refused_for_its_own_share_does_not_use_up_the_servers() {
        let ip = |last: u8| IpAddr::from([10, 0, 0, last]);
        let admission = Admission::new(2, 1);

        let _held = admission.admit(ip(1)).expect("room");
        for _ in 0..10 {
            assert_eq!(admission.admit(ip(1)).err(), Some(Refused::ClientFull));
        }
        assert!(
            admission.admit(ip(2)).is_ok(),
            "the second place is still there"
        );
        assert!(
            admission.clients.lock().unwrap().get(&ip(2)).is_none(),
            "and a client with nothing in progress is not kept"
        );
    }

    #[test]
    fn an_option_this_server_does_not_know_is_not_acknowledged() {
        // RFC 2347: options not in the OACK are simply not in effect. Echoing
        // one back would promise behaviour that does not exist.
        let (granted, _, _, _) = server().negotiate(&request(&[("rollover", "0")]), 1000);
        assert!(granted.is_empty());
    }
}
