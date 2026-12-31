//! The inventory's data access.
//!
//! Every method here is called from the path a machine is waiting on, so the
//! shapes are chosen for that: one query to look a machine up by address, one
//! write when something actually changed, and nothing that reads the whole
//! table to answer a question about one row.
//!
//! A write names the columns it changes and never puts a whole row back. A boot
//! and an operator write the same row at the same moment, and a row read before
//! the other's write would undo it: a spent one-shot would return, and the
//! machine would be installed again.
//!
//! Every write is also announced on the [`LiveFeed`], from here rather than
//! from the callers: a sighting over DHCP, a boot counted over HTTP and a pin
//! from the API all land in one of these methods, so this is the one place the
//! admin interface's live view cannot be missed by a new caller.

use std::ops::Deref;

use chrono::{DateTime, Utc};
use rainier_framework::database::expression::{any, col};
use rainier_framework::database::reexport::Value;
use rainier_framework::database::{statement, Assignment};
use rainier_framework::prelude::*;

use crate::app::models::Host;
use crate::app::services::{LiveFeed, LiveUpdate};
use crate::pxe::facts::ClientFacts;
use crate::pxe::mac::MacAddr;

pub struct HostRepository {
    inner: EntityRepository<Host>,
    database: Database,
    live: LiveFeed,
}

/// The columns that differ between two readings of one machine.
fn changed_columns(before: &Host, after: &Host) -> Vec<(String, Value)> {
    before
        .update_values()
        .into_iter()
        .zip(after.update_values())
        .filter(|(old, new)| old.1 != new.1)
        .map(|(_, (column, value))| (column.to_string(), value))
        .collect()
}

fn one(mac: MacAddr) -> Criteria {
    Criteria::new().where_eq("mac", mac.to_string())
}

impl HostRepository {
    #[must_use]
    pub fn new(database: Database) -> Self {
        Self {
            inner: EntityRepository::<Host>::new(database.clone()),
            database,
            live: LiveFeed::new(),
        }
    }

    /// Announce every change made here on this feed.
    #[must_use]
    pub fn with_live(mut self, live: LiveFeed) -> Self {
        self.live = live;
        self
    }

    fn announce(&self, host: &Host) {
        self.live.publish(|| LiveUpdate::Host(host.as_json()));
    }

    /// Announce a row changed by a statement that did not hand it back.
    ///
    /// One extra indexed read, and only when somebody is watching, so a browser
    /// shows the row as it really is rather than as the caller last read it.
    async fn announce_by_mac(&self, mac: MacAddr) {
        if !self.live.is_watched() {
            return;
        }
        if let Ok(Some(host)) = self.by_mac(mac).await {
            self.announce(&host);
        }
    }

    pub async fn by_mac(&self, mac: MacAddr) -> Result<Option<Host>> {
        self.inner.first_by("mac", mac.to_string().into()).await
    }

    /// Record that a machine was seen, and hand back the row.
    ///
    /// The `known` flag a rule matches on is decided here and nowhere else: it
    /// is false exactly once per machine, on the boot that creates the row.
    /// Deciding it by "was the row created in this call" rather than by a
    /// timestamp comparison is what makes it survive two boots a second apart.
    pub async fn observe(&self, facts: &ClientFacts) -> Result<(Host, bool)> {
        if let Some(before) = self.by_mac(facts.mac).await? {
            let mut host = before.clone();
            host.observe(facts);
            self.inner
                .update_matching(one(facts.mac), changed_columns(&before, &host))
                .await?;
            self.announce_by_mac(facts.mac).await;
            Ok((host, true))
        } else {
            let host = self.inner.create(Host::first_sighting(facts)).await?;
            self.announce(&host);
            Ok((host, false))
        }
    }

    /// Save the tags the caller changed on this row, and nothing else of it.
    pub async fn save_tags(&self, host: &Host) -> Result<()> {
        let tags = host
            .update_values()
            .into_iter()
            .filter(|(column, _)| *column == "tags")
            .map(|(column, value)| (column.to_string(), value))
            .collect();
        self.inner
            .update_matching(Criteria::new().where_eq("mac", host.mac.clone()), tags)
            .await?;
        if let Some(mac) = host.address() {
            self.announce_by_mac(mac).await;
        }
        Ok(())
    }

    /// Note that a machine booted a profile: the counter, the timestamp and
    /// the last profile, in one write. The database does the counting, so two
    /// boots at once are two.
    pub async fn record_boot(
        &self,
        mac: MacAddr,
        profile: Option<&str>,
        at: DateTime<Utc>,
    ) -> Result<()> {
        let set = vec![
            ("boot_count".to_string(), Assignment::Increment(1)),
            ("last_seen".to_string(), Assignment::Value(at.into())),
            (
                "last_profile".to_string(),
                Assignment::Value(profile.map(str::to_string).into()),
            ),
        ];
        let update =
            statement::update_matching_with::<Host>(self.database.dialect(), &one(mac), set);
        self.database.execute(update).await?;
        self.announce_by_mac(mac).await;
        Ok(())
    }

    /// Always boot this profile. `None` removes the pin.
    pub async fn pin(&self, mac: MacAddr, profile: Option<&str>) -> Result<bool> {
        self.set_column(mac, "pinned_profile", profile).await
    }

    /// Boot this profile once. `None` removes the one-shot.
    pub async fn set_once(&self, mac: MacAddr, profile: Option<&str>) -> Result<bool> {
        self.set_column(mac, "once_profile", profile).await
    }

    /// Clear a one-shot that has now been used.
    ///
    /// The `where` clause carries the profile that was consumed, so a one-shot
    /// set by an operator *between* the decision and this call is not thrown
    /// away by it. That gap is milliseconds wide and a rack is exactly where
    /// somebody lands in it.
    ///
    /// Not announced on its own: the only caller records the boot straight
    /// afterwards, and that announcement re-reads the row with the one-shot
    /// already gone. Announcing both would cost a query to say the same thing.
    pub async fn consume_once(&self, mac: MacAddr, consumed: &str) -> Result<bool> {
        let cleared = self
            .inner
            .update_column(
                Criteria::new()
                    .where_eq("mac", mac.to_string())
                    .where_eq("once_profile", consumed.to_string()),
                "once_profile",
                None::<String>,
            )
            .await?;
        Ok(cleared == 1)
    }

    async fn set_column(&self, mac: MacAddr, column: &str, value: Option<&str>) -> Result<bool> {
        let updated = self
            .inner
            .update_column(
                Criteria::new().where_eq("mac", mac.to_string()),
                column,
                value.map(str::to_string),
            )
            .await?;
        if updated == 1 {
            self.announce_by_mac(mac).await;
        }
        Ok(updated == 1)
    }

    /// The inventory, newest sighting first, optionally filtered.
    pub async fn page(
        &self,
        page: u64,
        per_page: u64,
        search: Option<&str>,
        tag: Option<&str>,
    ) -> Result<Paginated<Host>> {
        let term = search.map(str::trim).filter(|term| !term.is_empty());

        let criteria = Criteria::new()
            .order_by_desc("last_seen")
            .when(term.is_some(), |criteria| {
                // One typed box over the columns somebody would read off a
                // screen or a sticker.
                let term = term.unwrap_or_default();
                criteria.where_expr(any(["mac", "hostname", "vendor", "product", "serial"]
                    .map(|column| col(column).contains(term))))
            })
            // Tags are JSON text, so this is a substring match on the encoded
            // array. Quoting the tag keeps `lab` from matching `lab-retired`.
            .when(tag.is_some(), |criteria| {
                let quoted = format!("\"{}\"", tag.unwrap_or_default());
                criteria.where_expr(col("tags").contains(&quoted))
            });

        self.inner.paginate_matching(criteria, page, per_page).await
    }

    pub async fn all(&self) -> Result<Vec<Host>> {
        self.inner
            .matching(Criteria::new().order_by_desc("last_seen"))
            .await
    }

    pub async fn count(&self) -> Result<u64> {
        self.inner.count().await
    }

    /// Machines seen since a moment — "what booted today".
    pub async fn seen_since(&self, since: DateTime<Utc>) -> Result<u64> {
        self.inner
            .count_matching(Criteria::new().where_gte("last_seen", since))
            .await
    }

    pub async fn with_pins(&self) -> Result<Vec<Host>> {
        self.inner
            .matching(Criteria::new().where_not_null("pinned_profile"))
            .await
    }

    pub async fn forget(&self, mac: MacAddr) -> Result<bool> {
        let removed = self
            .inner
            .delete_matching(Criteria::new().where_eq("mac", mac.to_string()))
            .await?;
        if removed == 1 {
            self.live.publish(|| LiveUpdate::HostForgotten {
                mac: mac.to_string(),
            });
        }
        Ok(removed == 1)
    }
}

impl Deref for HostRepository {
    type Target = EntityRepository<Host>;

    fn deref(&self) -> &Self::Target {
        &self.inner
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pxe::arch::ClientArch;
    use crate::pxe::facts::Stage;

    #[test]
    fn a_sighting_writes_what_it_saw_and_nothing_an_operator_set() {
        let mac = "52:54:00:00:00:01".parse().expect("a MAC address");
        let facts = ClientFacts::new(mac, ClientArch::X64_UEFI, Stage::Ipxe);
        let mut before = Host::first_sighting(&facts);
        before.once_profile = Some("install".into());
        before.pinned_profile = Some("local".into());

        let mut later = facts.with_hostname(Some("rack-1".into()));
        later.at += chrono::Duration::seconds(5);
        let mut after = before.clone();
        after.observe(&later);

        let mut columns: Vec<String> = changed_columns(&before, &after)
            .into_iter()
            .map(|(column, _)| column)
            .collect();
        columns.sort();
        assert_eq!(columns, ["hostname", "last_seen"]);
    }
}
