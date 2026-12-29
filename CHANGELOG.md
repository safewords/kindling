# Changelog

What changed for somebody running kindling. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Changed

- Rainier is at `9a48cce`, from `48b3752`: a cached read survives its cache
  being down, a shutdown waits for the requests still being answered, a
  database, cache or queue password is hidden in every connection error, and
  TLS runs on aws-lc-rs.
- Every crate is held to `clippy::pedantic`; the lints that do not apply are
  allowed in `Cargo.toml`, each with its reason. No change in behaviour.

### Security

- **A boot script request is checked against the machine's DHCP exchange.**
  `GET /boot.ipxe?mac=…` is now honoured only from an address that hardware
  address used in the DHCP conversation this server saw. From anywhere else it
  is answered with the default profile, and nothing about the machine is read
  or changed: no pin or one-shot is followed or spent, no rule runs, the boot
  counter and the inventory row are left alone. On by default; `verify_source`
  under `[boot]` (`PXE_BOOT_VERIFY_SOURCE`) turns it off for networks where
  machines reach the HTTP port through NAT or a proxy, or get addresses
  without DHCP. It is off by itself when the DHCP listener is disabled. See
  "Who may ask for a machine's script" in the README.
- **The whole management API needs the token, reads included.** The
  inventory, the boot log, the policy with its profiles and revisions, the
  rule tester, the policy preview and the service settings were readable
  without it. They now need `PXE_API_TOKEN`, and are closed when none is set.
  `GET /api/health` stays open and now says only that the process is up; what
  it used to report is at `GET /api/status`, behind the token.
- **The live feed needs the token.** `/ws/live` sends nothing until the client
  has presented the token as its first message (`auth <token>`), closes a
  connection that does not, and refuses the upgrade when no token is set. The
  admin interface does this itself, and asks for the token before it shows
  anything.
- **TFTP transfers in progress are bounded**, in total and per client address
  (`[tftp] max_transfers`, default 256, and `max_transfers_per_client`,
  default 16). A request over the limit is dropped and retried by the client.
  A client can no longer negotiate a retransmission timeout above 10 seconds.
- **A TFTP file name with a multi-byte character in a particular position no
  longer aborts the request's task.**
- The README now says plainly what is readable without a token: every
  profile, by name, and every file under the boot root.

### Fixed

- **A policy change is no longer missed when it lands during a reload.** A
  reload that ran while the policy was being changed, from the command line or
  the admin interface, could leave the server on the old policy while it
  reported the new revision, until the next change or a restart.
- **Searching the inventory finds what was typed.** A `%` or `_` in the
  search box or the tag filter stood for "anything" and "any one character",
  so filtering by the tag `lab_1` also listed machines tagged `labX1`. Both
  are now ordinary characters.
