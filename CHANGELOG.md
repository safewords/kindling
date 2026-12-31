# Changelog

What changed for somebody running kindling. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- **Every screen and component of the admin interface has stories**, with a
  guide: `npm run storybook`. They are its tests too, and check that it can be
  used with a keyboard, with a screen reader and on a phone.
- The admin interface keeps its filters and tabs in the address, so a reload,
  Back and a shared link keep them.
- Leaving a page or closing a dialog with unsaved work asks first.

### Changed

- Forgetting, pinning, booting once and restoring a policy revision say, before
  they are confirmed, that a profile that installs erases everything on a
  machine's disks. All but the last name the machines.
- A machine that a filter hides is no longer selected, and one that a change to
  many machines was refused for stays selected.
- The configuration cannot be saved from one tab while the other has unsaved
  changes. Saving one used to lose the other's.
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

- A new profile's preview is drawn as soon as its kind is chosen. It waited for the first key.
- The × that removes a value from a condition is 24 px, a finger's width, with any font.
- **Tagging or pinning a machine while it boots can no longer bring back a
  one-shot it has used**, which could have installed it, and erased it, again.
  Writes now change only their own columns, and boots at the same moment are
  all counted.
- The configuration's text hides its secrets, as its list of settings already
  did. A secret left hidden is kept when the file is saved.
- An architecture is named once in help and error messages, not twice.
- **The admin interface no longer loses work or changes the wrong thing.**
  Emptying the box of a secret deleted it. A policy that somebody else changed
  during an edit was overwritten without a word. A slow answer to an older
  question replaced a newer one. A condition written on the command line in one
  of the shorter spellings was shown empty, and saving lost it. A cleared number
  was saved as 0. A new profile with the name of an existing one replaced it.
- **The admin interface says what is wrong.** A machine page said "not seen"
  when the server was not answering, the overview said "degraded" while it was
  loading and showed nothing at all when only the inventory was down, a wrong
  token gave no reason, and one lost connection was reported several times.
- **The admin interface can be used from the keyboard and with a screen
  reader.** Dialogs have a name and take the keyboard, Escape closes only the
  one on top, the text editors can be left with Escape and then Tab, and no
  text is too faint to read. Nothing scrolls sideways on a phone.
- **A policy change is no longer missed when it lands during a reload.** A
  reload that ran while the policy was being changed, from the command line or
  the admin interface, could leave the server on the old policy while it
  reported the new revision, until the next change or a restart.
- **Searching the inventory finds what was typed.** A `%` or `_` in the
  search box or the tag filter stood for "anything" and "any one character",
  so filtering by the tag `lab_1` also listed machines tagged `labX1`. Both
  are now ordinary characters.
