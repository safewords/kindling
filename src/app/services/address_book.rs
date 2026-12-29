//! Which addresses a machine was seen at during DHCP.
//!
//! `GET /boot.ipxe?mac=…` names its machine in the query string, and a query
//! string is whatever the sender typed. Taken at its word, anything that can
//! reach the HTTP port can ask as any machine: read the script a rule chose
//! for it, spend its one-shot, move its boot counter and write its inventory
//! row.
//!
//! This is the check on that word. The DHCP exchange a machine has just before
//! it fetches a script names its address (see `dhcp_addresses` in the proxy),
//! and it is remembered here; a script request for a hardware address is then
//! honoured only from an address that hardware address used.
//!
//! What it is not: proof. Everything remembered here came from the client, so
//! something on the machine's own segment that forges DHCP packets can vouch
//! for itself. It moves the bar from "can reach the HTTP port" to "is on the
//! boot segment and forging DHCP", which is the most a proxy that never sees a
//! lease can do — and is why the README still says to treat a profile as
//! readable by the boot network.
//!
//! Held in memory, like the loop breaker: the exchange it remembers is seconds
//! old when it is used, and a boot must not depend on the database. A restart
//! forgets it, so a machine caught between its DHCP exchange and its script
//! gets the default profile once and is right again on its next boot.

use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use crate::pxe::mac::MacAddr;

/// How long a sighting vouches for an address.
///
/// A script is fetched within seconds of the exchange. An hour covers a
/// machine left at an iPXE prompt or a menu and then sent round again, without
/// vouching for an address long after its lease could have moved.
const REMEMBERED_FOR: Duration = Duration::from_hours(1);

/// The most addresses kept for one machine. Firmware and iPXE each run their
/// own exchange and are usually, not always, given the same address.
const PER_MACHINE: usize = 4;

#[derive(Debug)]
pub struct AddressBook {
    remembered_for: Duration,
    /// The most machines remembered at once; the bound that stops forged
    /// hardware addresses from being a memory leak.
    capacity: usize,
    seen: Mutex<HashMap<MacAddr, Vec<(IpAddr, Instant)>>>,
}

impl Default for AddressBook {
    fn default() -> Self {
        Self::new(REMEMBERED_FOR, 16_384)
    }
}

impl AddressBook {
    #[must_use]
    pub fn new(remembered_for: Duration, capacity: usize) -> Self {
        Self {
            remembered_for,
            capacity: capacity.max(1),
            seen: Mutex::new(HashMap::new()),
        }
    }

    /// Remember that a DHCP packet tied this machine to this address.
    pub fn saw(&self, mac: MacAddr, address: IpAddr, now: Instant) {
        let mut seen = self.lock();

        if !seen.contains_key(&mac) && seen.len() >= self.capacity {
            let remembered_for = self.remembered_for;
            seen.retain(|_, addresses| {
                addresses.retain(|(_, at)| now.duration_since(*at) < remembered_for);
                !addresses.is_empty()
            });
            // Still full of live entries: drop the machine heard from longest
            // ago. It will be remembered again by its next packet.
            if seen.len() >= self.capacity {
                let stalest = seen
                    .iter()
                    .filter_map(|(mac, addresses)| {
                        addresses
                            .iter()
                            .map(|(_, at)| *at)
                            .max()
                            .map(|at| (*mac, at))
                    })
                    .min_by_key(|(_, at)| *at)
                    .map(|(mac, _)| mac);
                if let Some(stalest) = stalest {
                    seen.remove(&stalest);
                }
            }
        }

        let addresses = seen.entry(mac).or_default();
        addresses.retain(|(known, _)| *known != address);
        addresses.push((address, now));
        if addresses.len() > PER_MACHINE {
            addresses.remove(0);
        }
    }

    /// Whether this machine was recently seen at this address.
    pub fn vouches_for(&self, mac: MacAddr, address: IpAddr, now: Instant) -> bool {
        let address = canonical(address);
        self.lock().get(&mac).is_some_and(|addresses| {
            addresses.iter().any(|(known, at)| {
                *known == address && now.duration_since(*at) < self.remembered_for
            })
        })
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<MacAddr, Vec<(IpAddr, Instant)>>> {
        // Plain data; a panic elsewhere cannot leave it half-written.
        self.seen
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

/// An IPv4 client on a dual-stack listener arrives as `::ffff:a.b.c.d`.
fn canonical(address: IpAddr) -> IpAddr {
    match address {
        IpAddr::V6(v6) => v6.to_ipv4_mapped().map_or(IpAddr::V6(v6), IpAddr::V4),
        v4 @ IpAddr::V4(_) => v4,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mac(last: u8) -> MacAddr {
        format!("18:66:da:00:00:{last:02x}").parse().unwrap()
    }

    fn ip(text: &str) -> IpAddr {
        text.parse().unwrap()
    }

    #[test]
    fn a_machine_is_vouched_for_at_the_address_it_was_seen_at_and_no_other() {
        let book = AddressBook::default();
        let now = Instant::now();
        book.saw(mac(1), ip("10.0.0.50"), now);

        assert!(book.vouches_for(mac(1), ip("10.0.0.50"), now));
        assert!(!book.vouches_for(mac(1), ip("10.0.0.51"), now));
        assert!(
            !book.vouches_for(mac(2), ip("10.0.0.50"), now),
            "an address vouches for the machine seen at it, not for whoever asks from it"
        );
    }

    #[test]
    fn a_machine_nobody_has_seen_is_not_vouched_for() {
        let book = AddressBook::default();
        assert!(!book.vouches_for(mac(1), ip("10.0.0.50"), Instant::now()));
    }

    #[test]
    fn a_sighting_stops_vouching_once_it_is_old() {
        let book = AddressBook::new(Duration::from_secs(60), 16);
        let then = Instant::now();
        book.saw(mac(1), ip("10.0.0.50"), then);

        assert!(book.vouches_for(mac(1), ip("10.0.0.50"), then + Duration::from_secs(59)));
        assert!(!book.vouches_for(mac(1), ip("10.0.0.50"), then + Duration::from_secs(61)));
    }

    #[test]
    fn firmware_and_ipxe_being_given_different_addresses_are_both_remembered() {
        let book = AddressBook::default();
        let now = Instant::now();
        book.saw(mac(1), ip("10.0.0.50"), now);
        book.saw(mac(1), ip("10.0.0.51"), now);

        assert!(book.vouches_for(mac(1), ip("10.0.0.50"), now));
        assert!(book.vouches_for(mac(1), ip("10.0.0.51"), now));
    }

    #[test]
    fn only_the_newest_few_addresses_are_kept_for_one_machine() {
        let book = AddressBook::default();
        let now = Instant::now();
        for last in 1..=(PER_MACHINE as u8 + 1) {
            book.saw(mac(1), ip(&format!("10.0.0.{last}")), now);
        }
        assert!(!book.vouches_for(mac(1), ip("10.0.0.1"), now));
        assert!(book.vouches_for(mac(1), ip("10.0.0.2"), now));
    }

    #[test]
    fn the_book_is_bounded_however_many_hardware_addresses_are_claimed() {
        let book = AddressBook::new(Duration::from_secs(3600), 3);
        let start = Instant::now();
        for last in 1..=10u8 {
            book.saw(
                mac(last),
                ip("10.0.0.9"),
                start + Duration::from_secs(u64::from(last)),
            );
        }
        assert_eq!(book.lock().len(), 3);
        // The most recent are the ones kept.
        let now = start + Duration::from_secs(11);
        assert!(book.vouches_for(mac(10), ip("10.0.0.9"), now));
        assert!(!book.vouches_for(mac(1), ip("10.0.0.9"), now));
    }

    #[test]
    fn an_ipv4_client_on_a_dual_stack_listener_is_the_same_client() {
        let book = AddressBook::default();
        let now = Instant::now();
        book.saw(mac(1), ip("10.0.0.50"), now);
        assert!(book.vouches_for(mac(1), ip("::ffff:10.0.0.50"), now));
    }
}
