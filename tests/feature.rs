//! Feature tests — the real kernel, the real routes, the real database.
//!
//! What is asserted here is the boot itself: the three-step conversation a
//! machine actually has with this server, and the things that go wrong in it.
//! The rule engine is covered in unit tests next to the code; these are about
//! the seams between it, the inventory and the wire.

// The boot lock is held across the boot's awaits deliberately: serialising the
// boot is the point of it. Safe because `#[tokio::test]` runs on a
// current-thread runtime, so the guard never crosses a thread.
#![allow(clippy::await_holding_lock)]
use std::sync::Arc;

use pxe::app::repositories::{BootEventRepository, HostRepository, PolicyRepository};
use pxe::app::services::{BootService, EditMeta, RuleStore};
use pxe::pxe::mac::MacAddr;
use pxe::pxe::rules::PolicyDocument;
use pxe::Mode;
use rainier_framework::prelude::*;
use rainier_framework::testing::TestApp;

static BOOTING: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// A booted server, plus the handful of things a test reaches for.
struct Server {
    app: TestApp,
}

/// The policy these tests run against: a menu, an installer, rules that
/// classify and rules that image. Put into the database the way an operator
/// would — through the store, as a revision — because there is no other way
/// in: a new database starts with the starter, which answers nobody.
fn fixture() -> serde_json::Value {
    serde_json::json!({
        "settings": {
            "default_profile": "menu"
        },
        "bootloaders": {
            "bios": "undionly.kpxe",
            "x86-uefi": "ipxe32.efi",
            "x64-uefi": "ipxe.efi",
            "arm64-uefi": "ipxe-arm64.efi",
            "default": "ipxe.efi"
        },
        "profiles": {
            "local": {
                "label": "Boot from the local disk",
                "kind": "local"
            },
            "hands-off": {
                "label": "Leave this machine alone",
                "kind": "ignore"
            },
            "menu": {
                "label": "kindling netboot",
                "kind": "menu",
                "timeout": 30,
                "default": "local",
                "entries": [
                    {
                        "profile": "local",
                        "key": "l"
                    },
                    {
                        "profile": "ubuntu-2404",
                        "key": "u"
                    },
                    {
                        "profile": "arch-r630",
                        "key": "a"
                    },
                    {
                        "profile": "memtest",
                        "key": "m"
                    },
                    {
                        "profile": "shell",
                        "key": "s"
                    }
                ]
            },
            "ubuntu-2404": {
                "label": "Ubuntu 24.04 — unattended install",
                "description": "Wipes the disk. Do not point a rule at this without meaning it.",
                "kernel": "{{boot}}/images/ubuntu-24.04/vmlinuz",
                "initrd": [
                    "{{boot}}/images/ubuntu-24.04/initrd"
                ],
                "cmdline": "ip=dhcp url={{boot}}/images/ubuntu-24.04/ubuntu.iso autoinstall ds=nocloud-net;s={{base}}/seed/{{mac-hyphenless}}/ cloud-config-url=/dev/null"
            },
            "arch-r630": {
                "label": "Arch Linux on a ZFS mirror (R630) — unattended install",
                "description": "WIPES both Kingston SSDs: LUKS2 + TPM2, ZFS mirror root, cephadm. Refuses to touch disks that already hold the install.",
                "kernel": "{{boot}}/images/archlinux/arch/boot/x86_64/vmlinuz-linux",
                "initrd": [
                    "{{boot}}/images/archlinux/arch/boot/x86_64/initramfs-linux.img"
                ],
                "cmdline": "ip=dhcp BOOTIF=01-${netX/mac:hexhyp} archisobasedir=arch archiso_http_srv={{boot}}/images/archlinux/ cow_spacesize=8G script={{boot}}/images/archlinux/install-r630.sh console=ttyS1,115200n8 console=tty0"
            },
            "arch-r630-reinstall": {
                "label": "Arch Linux on a ZFS mirror (R630) — REINSTALL, wipes the existing pool",
                "kernel": "{{boot}}/images/archlinux/arch/boot/x86_64/vmlinuz-linux",
                "initrd": [
                    "{{boot}}/images/archlinux/arch/boot/x86_64/initramfs-linux.img"
                ],
                "cmdline": "ip=dhcp BOOTIF=01-${netX/mac:hexhyp} archisobasedir=arch archiso_http_srv={{boot}}/images/archlinux/ cow_spacesize=8G script={{boot}}/images/archlinux/install-r630.sh reinstall=yes console=ttyS1,115200n8 console=tty0"
            },
            "memtest": {
                "label": "Memtest86+",
                "kernel": "{{boot}}/images/memtest/memtest.efi"
            },
            "shell": {
                "label": "iPXE shell",
                "script": "#!ipxe\necho Dropping to a shell on {{mac}} ({{vendor}} {{product}})\necho This server is {{server}}\nshell\n"
            }
        },
        "rule": [
            {
                "name": "never-touch-network-gear",
                "description": "Switches, APs and routers are left entirely alone.",
                "priority": 1000,
                "profile": "hands-off",
                "when": {
                    "device_class": [
                        "network"
                    ]
                }
            },
            {
                "name": "held-machines-boot-their-disks",
                "priority": 900,
                "profile": "local",
                "when": {
                    "tag": [
                        "hold"
                    ]
                }
            },
            {
                "name": "r630-gets-arch-on-zfs",
                "description": "Dell PowerEdge R630: Arch Linux, ZFS mirror on the Kingston SSDs, TPM-unlocked LUKS, cephadm.",
                "priority": 200,
                "profile": "arch-r630",
                "tag": [
                    "provisioned",
                    "arch-zfs",
                    "ceph"
                ],
                "when": {
                    "product": [
                        "PowerEdge R630*"
                    ],
                    "known": false
                },
                "unless": {
                    "tag": [
                        "no-install"
                    ]
                }
            },
            {
                "name": "tag-virtual-machines",
                "priority": 500,
                "tag": [
                    "virtual"
                ],
                "when": {
                    "device_class": [
                        "virtual"
                    ]
                }
            },
            {
                "name": "tag-by-subnet",
                "priority": 500,
                "tag": [
                    "lab"
                ],
                "when": {
                    "subnet": [
                        "10.20.0.0/16"
                    ]
                }
            },
            {
                "name": "image-new-machines",
                "description": "Anything that has never booted here gets provisioned.",
                "priority": 100,
                "profile": "ubuntu-2404",
                "tag": [
                    "provisioned"
                ],
                "when": {
                    "known": false,
                    "device_class": [
                        "physical",
                        "virtual"
                    ]
                },
                "unless": {
                    "tag": [
                        "no-install"
                    ]
                }
            },
            {
                "name": "reimage-overnight-only",
                "priority": 90,
                "profile": "ubuntu-2404",
                "when": {
                    "tag": [
                        "reimage"
                    ],
                    "time_between": [
                        "22:00",
                        "06:00"
                    ]
                }
            },
            {
                "name": "stop-reimaging-after-three-tries",
                "priority": 80,
                "profile": "menu",
                "when": {
                    "tag": [
                        "reimage"
                    ],
                    "boots_at_least": 3
                }
            },
            {
                "name": "old-optiplexes-get-the-menu",
                "priority": 50,
                "profile": "menu",
                "when": {
                    "vendor": [
                        "Dell"
                    ],
                    "product": [
                        "OptiPlex 70*",
                        "OptiPlex 30*"
                    ]
                }
            },
            {
                "name": "everything-else-boots-its-disk",
                "priority": -100,
                "profile": "local"
            }
        ]
    })
}

async fn with_fixture(app: Arc<Application>) -> Arc<Application> {
    let store = app.resolve::<RuleStore>().expect("the policy store");
    let document: PolicyDocument =
        serde_json::from_value(fixture()).expect("the fixture is a policy document");
    store
        .replace(EditMeta::new("the test fixture", "test"), document)
        .await
        .expect("the fixture policy loads");
    app
}

impl Server {
    /// A server with an API token, driven by a client that sends it — what an
    /// operator's `curl` or the admin interface is.
    ///
    /// The source check on boot scripts is off here: these tests ask for
    /// scripts without first having the DHCP conversation, because what they
    /// are about is the policy. [`Server::checking_sources`] is the one that
    /// has it on, as a deployment does.
    async fn boot() -> Self {
        Self::with(&[("PXE_BOOT_VERIFY_SOURCE", "false")])
            .await
            .authenticated()
    }

    /// As deployed: a script request must come from the machine it names.
    async fn checking_sources() -> Self {
        Self::with(&[]).await.authenticated()
    }

    /// A server nobody set a token on.
    async fn without_a_token() -> Self {
        let app = {
            let _booting = BOOTING
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            let mut env = pxe::environment(Mode::Testing);
            env.set("PXE_BOOT_VERIFY_SOURCE", "false");
            pxe::boot_with(Mode::Testing, env.isolated())
                .await
                .expect("the server should boot")
        };
        Self {
            app: TestApp::new(with_fixture(app).await).expect("a kernel"),
        }
    }

    /// The token has to be in the environment rather than set afterwards: the
    /// guard resolves it once, when the middleware stack is built at boot.
    /// That it *cannot* be changed later is the point of the design, not a
    /// limitation of the test.
    async fn with(settings: &[(&str, &str)]) -> Self {
        let app = {
            let _booting = BOOTING
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            let mut env = pxe::environment(Mode::Testing);
            env.set("PXE_API_TOKEN", TEST_TOKEN);
            for (name, value) in settings {
                env.set(*name, *value);
            }
            pxe::boot_with(Mode::Testing, env.isolated())
                .await
                .expect("the server should boot")
        };
        Self {
            app: TestApp::new(with_fixture(app).await).expect("a kernel"),
        }
    }

    fn authenticated(self) -> Self {
        Self {
            app: self.app.with_header("x-pxe-token", TEST_TOKEN),
        }
    }

    /// A request with no token on it, whatever this server's client sends.
    async fn anonymous(
        &self,
        method: rainier_framework::http::Method,
        path: &str,
    ) -> rainier_framework::testing::TestResponse {
        self.app
            .send(
                rainier_framework::http::Request::builder()
                    .method(method)
                    .uri(path)
                    .build(),
            )
            .await
    }

    fn hosts(&self) -> Arc<HostRepository> {
        self.app.resolve::<HostRepository>().expect("the inventory")
    }

    fn events(&self) -> Arc<BootEventRepository> {
        self.app
            .resolve::<BootEventRepository>()
            .expect("the boot log")
    }

    fn service(&self) -> Arc<BootService> {
        self.app.resolve::<BootService>().expect("the boot service")
    }

    /// What iPXE asks for once it has read the machine's own tables.
    fn boot_url(&self, mac: &str, extra: &str) -> String {
        format!("/boot.ipxe?mac={mac}&arch=x86_64&platform=efi{extra}")
    }
}

fn mac(text: &str) -> MacAddr {
    text.parse().expect("a MAC address")
}

#[tokio::test]
async fn the_status_endpoint_reports_the_policy_it_is_running() {
    let server = Server::boot().await;

    server
        .app
        .get("/api/status")
        .await
        .assert_ok()
        .assert_json_path("status", "ok")
        .assert_json_path("inventory.status", "ok");
}

#[tokio::test]
async fn the_health_probe_needs_no_token_and_says_only_that_the_server_is_up() {
    let server = Server::boot().await;

    let health = server
        .anonymous(rainier_framework::http::Method::GET, "/api/health")
        .await;
    health.assert_ok();
    assert_eq!(
        health.json(),
        serde_json::json!({ "status": "ok" }),
        "nothing about the policy, the inventory or the build"
    );
}

/// Every route that reads the inventory, the policy or the configuration.
const READS: &[(&str, &str)] = &[
    ("GET", "/api/status"),
    ("GET", "/api/hosts"),
    ("GET", "/api/hosts/18:66:da:11:22:33"),
    ("GET", "/api/events"),
    ("GET", "/api/facets"),
    ("GET", "/api/rules"),
    ("GET", "/api/profiles"),
    ("GET", "/api/policy"),
    ("GET", "/api/policy/schema"),
    ("GET", "/api/policy/revisions"),
    ("GET", "/api/policy/revisions/1"),
    ("GET", "/api/policy/templates"),
    ("GET", "/api/config"),
    ("POST", "/api/policy/validate"),
    ("POST", "/api/policy/preview"),
    ("POST", "/api/policy/profiles/render"),
    ("POST", "/api/config/validate"),
    ("POST", "/api/rules/test"),
];

#[tokio::test]
async fn nothing_in_the_api_can_be_read_without_the_token() {
    // A profile is a whole boot script and the inventory is a map of the
    // network. "It only reads" is not a reason for either to be open.
    let server = Server::boot().await;

    for (method, path) in READS {
        let method: rainier_framework::http::Method = method.parse().unwrap();
        server
            .anonymous(method.clone(), path)
            .await
            .assert_status(StatusCode::UNAUTHORIZED);

        // And a wrong token is no better than none.
        server
            .app
            .send(
                rainier_framework::http::Request::builder()
                    .method(method)
                    .uri(*path)
                    .header("x-pxe-token", "not-the-token")
                    .build(),
            )
            .await
            .assert_status(StatusCode::UNAUTHORIZED);
    }

    // With it, the same reads answer.
    server.app.get("/api/policy").await.assert_ok();
    server.app.get("/api/profiles").await.assert_ok();
    server.app.get("/api/events").await.assert_ok();
}

#[tokio::test]
async fn a_machine_needs_no_token_to_boot() {
    // The other half: what a machine fetches cannot be behind a token,
    // because a machine has nothing to present.
    let server = Server::boot().await;
    let get = rainier_framework::http::Method::GET;

    server
        .anonymous(get.clone(), "/boot.ipxe")
        .await
        .assert_ok()
        .assert_contains("#!ipxe");
    server
        .anonymous(get.clone(), &server.boot_url("18:66:da:10:20:30", ""))
        .await
        .assert_ok()
        .assert_contains("#!ipxe");
    server
        .anonymous(get, "/profiles/local.ipxe")
        .await
        .assert_ok()
        .assert_contains("#!ipxe");
}

#[tokio::test]
async fn a_machine_with_no_query_is_sent_back_to_ask_again_properly() {
    // The reflector. iPXE has just started and this server knows nothing about
    // the machine beyond an address it has not been told, so the first answer
    // is a script that asks.
    let server = Server::boot().await;

    let response = server.app.get("/boot.ipxe").await;
    response
        .assert_ok()
        .assert_contains("#!ipxe")
        .assert_contains("chain ");

    assert!(
        response.text().contains("${netX/mac:hexhyp}"),
        "the machine expands its own address: {}",
        response.text()
    );
    assert!(
        response.text().contains("${product:uristring}"),
        "and everything else it knows about itself: {}",
        response.text()
    );
}

#[tokio::test]
async fn a_machine_is_recorded_the_first_time_it_asks_and_not_declared_in_advance() {
    let server = Server::boot().await;
    let address = "18:66:da:11:22:33";

    assert!(server.hosts().by_mac(mac(address)).await.unwrap().is_none());

    server
        .app
        .get(&server.boot_url(address, "&product=OptiPlex%207090&manufacturer=Dell%20Inc."))
        .await
        .assert_ok();

    let host = server
        .hosts()
        .by_mac(mac(address))
        .await
        .unwrap()
        .expect("recorded");
    assert_eq!(
        host.vendor.as_deref(),
        Some("Dell"),
        "identified from the OUI, not the query"
    );
    assert_eq!(host.product.as_deref(), Some("OptiPlex 7090"));
    assert_eq!(host.arch, "x64-uefi");
    assert_eq!(host.boot_count, 1);
}

#[tokio::test]
async fn a_machine_is_new_exactly_once() {
    // The property the `known = false` rule hangs on, and the one that is easy
    // to get wrong: the row is created before the decision is made, so reading
    // `known` off the row would make every machine known on its first boot.
    let server = Server::boot().await;
    let address = "52:54:00:aa:bb:cc";

    let first = server.app.get(&server.boot_url(address, "")).await;
    first.assert_ok();

    let second = server.app.get(&server.boot_url(address, "")).await;
    second.assert_ok();

    assert_ne!(
        first.text(),
        second.text(),
        "a machine that has booted here before is not a new machine"
    );

    let host = server
        .hosts()
        .by_mac(mac(address))
        .await
        .unwrap()
        .expect("recorded");
    assert_eq!(host.boot_count, 2);
}

#[tokio::test]
async fn every_stage_of_a_boot_leaves_a_line_in_the_log() {
    let server = Server::boot().await;
    let address = "18:66:da:44:55:66";

    server
        .app
        .get(&server.boot_url(address, ""))
        .await
        .assert_ok();

    let events = server.events().for_mac(mac(address), 10).await.unwrap();
    assert!(!events.is_empty(), "serving a script is an event");

    let script = events
        .iter()
        .find(|event| event.kind == "script")
        .expect("a script event");
    assert!(
        script.profile.is_some(),
        "and it records what the machine was sent"
    );
    assert!(script.rule.is_some(), "and which rule decided");
}

#[tokio::test]
async fn a_profile_can_be_fetched_by_name_and_an_unknown_one_is_a_404() {
    // This is where a menu selection lands, so the `.ipxe` suffix a menu adds
    // has to resolve to the same profile as the bare name.
    let server = Server::boot().await;

    server
        .app
        .get("/profiles/local")
        .await
        .assert_ok()
        .assert_contains("#!ipxe");
    server
        .app
        .get("/profiles/local.ipxe")
        .await
        .assert_ok()
        .assert_contains("#!ipxe");
    server
        .app
        .get("/profiles/no-such-profile.ipxe")
        .await
        .assert_not_found();
}

#[tokio::test]
async fn the_api_is_closed_when_no_token_is_configured() {
    // Not open. This server decides what a fleet executes at power-on.
    let server = Server::without_a_token().await;
    let address = "18:66:da:77:88:99";
    server
        .app
        .get(&server.boot_url(address, ""))
        .await
        .assert_ok();

    server
        .app
        .post(
            &format!("/api/hosts/{address}/pin"),
            &serde_json::json!({ "profile": "local" }),
        )
        .await
        .assert_status(StatusCode::SERVICE_UNAVAILABLE);

    server
        .app
        .post_empty("/api/rules/reload")
        .await
        .assert_status(StatusCode::SERVICE_UNAVAILABLE);

    // Reading is closed with it: there is no token to have presented.
    for (method, path) in READS {
        server
            .anonymous(method.parse().unwrap(), path)
            .await
            .assert_status(StatusCode::SERVICE_UNAVAILABLE);
    }

    // The machine itself still booted, above, and still can.
    server
        .app
        .get(&server.boot_url(address, ""))
        .await
        .assert_ok();
}

#[tokio::test]
async fn a_pin_overrides_the_rules_and_a_one_shot_overrides_the_pin() {
    // Driven through the repository rather than the API, because the API is
    // closed without a token and what is under test is the precedence.
    let server = Server::boot().await;
    let address = "18:66:da:ab:cd:ef";
    server
        .app
        .get(&server.boot_url(address, ""))
        .await
        .assert_ok();

    server
        .hosts()
        .pin(mac(address), Some("memtest"))
        .await
        .unwrap();
    let pinned = server.app.get(&server.boot_url(address, "")).await;
    pinned.assert_ok().assert_contains("memtest");

    server
        .hosts()
        .set_once(mac(address), Some("shell"))
        .await
        .unwrap();
    let once = server.app.get(&server.boot_url(address, "")).await;
    once.assert_ok().assert_contains("shell");

    // And the one-shot is spent, so the pin is back in force.
    let host = server.hosts().by_mac(mac(address)).await.unwrap().unwrap();
    assert_eq!(host.once_profile, None, "the one-shot was used up");
    assert_eq!(host.pinned_profile.as_deref(), Some("memtest"));

    server
        .app
        .get(&server.boot_url(address, ""))
        .await
        .assert_ok()
        .assert_contains("memtest");
}

#[tokio::test]
async fn a_tag_carves_a_machine_out_of_the_policy() {
    // What `pxe:tag --add=hold` is for: taking one machine out of a rule
    // without naming its address in the rule file.
    let server = Server::boot().await;
    let address = "18:66:da:de:ad:01";

    let before = server.app.get(&server.boot_url(address, "")).await;
    before.assert_ok();

    let mut host = server.hosts().by_mac(mac(address)).await.unwrap().unwrap();
    host.add_tag("hold");
    server.hosts().save_tags(&host).await.unwrap();

    let after = server.app.get(&server.boot_url(address, "")).await;
    after.assert_ok();
    assert!(
        after.text().contains("sanboot") || after.text().contains("exit 0"),
        "a held machine boots its own disk: {}",
        after.text()
    );
}

async fn host_named(server: &Server, address: &str, hostname: &str) {
    server
        .app
        .get(&server.boot_url(address, ""))
        .await
        .assert_ok();
    let mut host = server.hosts().by_mac(mac(address)).await.unwrap().unwrap();
    host.hostname = Some(hostname.into());
    server.hosts().update(&host).await.unwrap();
}

async fn hostnames_found(server: &Server, query: &str) -> Vec<String> {
    let response = server.app.get(&format!("/api/hosts?{query}")).await;
    response.assert_ok();
    let mut names: Vec<String> = response.json()["data"]
        .as_array()
        .unwrap()
        .iter()
        .map(|host| host["hostname"].as_str().unwrap().to_string())
        .collect();
    names.sort();
    names
}

#[tokio::test]
async fn an_underscore_in_a_host_search_is_searched_for_literally() {
    let server = Server::boot().await;
    host_named(&server, "18:66:da:00:00:01", "node_1").await;
    host_named(&server, "18:66:da:00:00:02", "nodex1").await;

    assert_eq!(hostnames_found(&server, "search=node_1").await, ["node_1"]);
}

#[tokio::test]
async fn a_percent_in_a_host_search_is_searched_for_literally() {
    let server = Server::boot().await;
    host_named(&server, "18:66:da:00:00:01", "load50%").await;
    host_named(&server, "18:66:da:00:00:02", "load500").await;

    assert_eq!(hostnames_found(&server, "search=50%25").await, ["load50%"]);
}

#[tokio::test]
async fn a_host_search_matches_part_of_any_column_a_person_would_read() {
    let server = Server::boot().await;
    host_named(&server, "18:66:da:00:00:01", "first").await;
    host_named(&server, "18:66:da:00:00:02", "second").await;
    let mut host = server
        .hosts()
        .by_mac(mac("18:66:da:00:00:02"))
        .await
        .unwrap()
        .unwrap();
    host.vendor = Some("Acme Corp".into());
    host.product = Some("Tower 9".into());
    host.serial = Some("SN-778".into());
    server.hosts().update(&host).await.unwrap();

    for part in ["00:00:02", "seco", "cme", "ower", "778"] {
        assert_eq!(
            hostnames_found(&server, &format!("search={part}")).await,
            ["second"],
            "{part}"
        );
    }
    assert_eq!(
        hostnames_found(&server, "search=18:66").await,
        ["first", "second"]
    );
}

#[tokio::test]
async fn a_tag_filter_matches_that_whole_tag_and_no_other() {
    let server = Server::boot().await;
    for (address, tag) in [
        ("18:66:da:00:00:01", "lab_1"),
        ("18:66:da:00:00:02", "labX1"),
        ("18:66:da:00:00:03", "lab_1-retired"),
    ] {
        host_named(&server, address, tag).await;
        let mut host = server.hosts().by_mac(mac(address)).await.unwrap().unwrap();
        host.add_tag(tag);
        server.hosts().save_tags(&host).await.unwrap();
    }

    assert_eq!(hostnames_found(&server, "tag=lab_1").await, ["lab_1"]);
}

#[tokio::test]
async fn the_rule_tester_explains_itself_and_changes_nothing() {
    let server = Server::boot().await;
    let address = "00:00:0c:11:22:33"; // Cisco: network gear

    let response = server
        .app
        .post(
            "/api/rules/test",
            &serde_json::json!({ "mac": address, "arch": "bios" }),
        )
        .await;

    response
        .assert_ok()
        .assert_json_path("decision.profile", "hands-off")
        .assert_json_path("facts.device_class", "network");

    let trace = response.json()["trace"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    assert!(!trace.is_empty(), "the trace is the point of the endpoint");

    // A dry run must not invent a machine.
    assert!(
        server.hosts().by_mac(mac(address)).await.unwrap().is_none(),
        "asking a question should not create a row"
    );
}

#[tokio::test]
async fn the_server_stays_quiet_for_a_machine_the_policy_says_to_ignore() {
    // `kind = "ignore"` is a real answer on a network that has another boot
    // server on it.
    let server = Server::boot().await;

    let facts = pxe::pxe::facts::ClientFacts::new(
        mac("00:00:0c:aa:bb:cc"),
        pxe::pxe::arch::ClientArch::BIOS,
        pxe::pxe::facts::Stage::Firmware,
    )
    .identified(server.service().ouis());

    let answer =
        pxe::pxe::dhcp::proxy::BootPolicy::firmware_answer(&*server.service(), facts).await;

    assert!(answer.is_none(), "a switch is offered nothing at all");
}

#[tokio::test]
async fn the_firmware_stage_chainloads_ipxe_and_the_ipxe_stage_does_not() {
    // The check that stops a machine chainloading iPXE from iPXE for ever.
    let server = Server::boot().await;
    let service = server.service();

    let firmware = pxe::pxe::facts::ClientFacts::new(
        mac("18:66:da:12:34:56"),
        pxe::pxe::arch::ClientArch::X64_UEFI,
        pxe::pxe::facts::Stage::Firmware,
    )
    .identified(service.ouis());

    let first = pxe::pxe::dhcp::proxy::BootPolicy::firmware_answer(&*service, firmware.clone())
        .await
        .expect("a physical machine is answered");
    assert!(
        first.file.ends_with(".efi"),
        "the loader, over TFTP: {}",
        first.file
    );

    let already_running = firmware.with_user_class(Some("iPXE".into()));
    let second = pxe::pxe::dhcp::proxy::BootPolicy::firmware_answer(&*service, already_running)
        .await
        .expect("answered");
    assert!(
        second.file.ends_with("/boot.ipxe"),
        "the script, over HTTP: {}",
        second.file
    );
}

#[tokio::test]
async fn every_admin_screen_is_served_the_same_shell() {
    // The interface is a single page application, so the server's whole job
    // here is to hand over a document with the bundle in it. Each path is
    // declared rather than caught by a fallback — on this server a mistyped
    // URL is as likely to be a machine asking for a boot file as a person, and
    // it should 404 rather than get HTML.
    let server = Server::boot().await;

    for path in [
        "/",
        "/devices",
        "/devices/18:66:da:11:22:33",
        "/policy",
        "/config",
        "/events",
    ] {
        let response = server.app.get(path).await;
        response.assert_ok();
        assert!(
            response.text().contains("id=\"app\""),
            "`{path}` should serve the shell, got: {}",
            &response.text()[..response.text().len().min(200)]
        );
    }

    // And a path nobody declared is still a 404.
    server.app.get("/not-a-screen").await.assert_not_found();
}

#[tokio::test]
async fn the_shell_carries_the_built_bundle_and_the_server_facts() {
    // `@vite` resolves the content-hashed filenames out of the manifest, so a
    // shell that names none of them is one whose assets never built.
    let server = Server::boot().await;
    let response = server.app.get("/").await;
    response.assert_ok();

    let body = response.text();
    assert!(
        body.contains("/build/assets/"),
        "the bundle should be linked: {body}"
    );

    // Handed over in the document so the first screen renders without a round
    // trip to find out what this server calls itself.
    assert!(body.contains("data-server="), "{body}");
    assert!(body.contains("data-base="), "{body}");
}

#[tokio::test]
async fn a_file_under_the_boot_root_is_served_and_a_path_outside_it_is_not() {
    let server = Server::boot().await;

    // The root ships a README, which is a real file to ask for.
    server.app.get("/boot/README.md").await.assert_ok();

    for attempt in [
        "/boot/../Cargo.toml",
        "/boot/../../etc/passwd",
        "/boot/.env",
    ] {
        let response = server.app.get(attempt).await;
        assert_ne!(
            response.status(),
            StatusCode::OK,
            "`{attempt}` resolved to something it should not have"
        );
    }
}

#[tokio::test]
async fn a_machine_chainloading_in_a_circle_is_given_the_script_it_was_trying_to_reach() {
    // The failure this server cannot detect any other way: iPXE that announces
    // itself neither by user class (option 77) nor by its own options
    // (option 175) — a relay stripped them, or the build never set them. Every
    // individual exchange looks perfectly correct, and the machine loops until
    // somebody walks over to it.
    let server = Server::boot().await;
    let service = server.service();
    let address = mac("18:66:da:10:0b:01");

    let lap = |xid: u32| {
        pxe::pxe::facts::ClientFacts::new(
            address,
            pxe::pxe::arch::ClientArch::X64_UEFI,
            pxe::pxe::facts::Stage::Firmware,
        )
        .with_vendor_class(Some("PXEClient:Arch:00007".into()))
        // Deliberately silent: this is the machine the detection misses.
        .with_transaction(Some(xid))
        .identified(service.ouis())
    };

    // The first laps are answered normally — being slow is not being lost.
    for xid in 0..3 {
        let answer = pxe::pxe::dhcp::proxy::BootPolicy::firmware_answer(&*service, lap(xid))
            .await
            .expect("answered");
        assert!(answer.file.ends_with(".efi"), "lap {xid}: {}", answer.file);
    }

    // By the fourth whole transaction it is plainly going in circles, and the
    // script is what it was trying to get to all along.
    let broken = pxe::pxe::dhcp::proxy::BootPolicy::firmware_answer(&*service, lap(3))
        .await
        .expect("answered");

    assert!(broken.file.ends_with("/boot.ipxe"), "{}", broken.file);
    assert_eq!(broken.reason, "the chainload was looping");

    // And it is in the boot log, not only in the process log.
    let events = server.events().for_mac(address, 10).await.unwrap();
    assert!(
        events.iter().any(|event| {
            event
                .detail
                .as_deref()
                .is_some_and(|detail| detail.contains("looping"))
        }),
        "the recovery should be visible in `pxe:log`: {events:#?}"
    );
}

#[tokio::test]
async fn retransmitting_one_request_is_never_mistaken_for_a_loop() {
    // A lossy network makes firmware repeat its DISCOVER. Treating that as a
    // loop would break a boot that was only slow — so the transaction id, not
    // the request count, is what the breaker counts.
    let server = Server::boot().await;
    let service = server.service();
    let address = mac("18:66:da:10:0b:02");

    for _ in 0..10 {
        let facts = pxe::pxe::facts::ClientFacts::new(
            address,
            pxe::pxe::arch::ClientArch::X64_UEFI,
            pxe::pxe::facts::Stage::Firmware,
        )
        .with_vendor_class(Some("PXEClient:Arch:00007".into()))
        .with_transaction(Some(0xabcd_1234))
        .identified(service.ouis());

        let answer = pxe::pxe::dhcp::proxy::BootPolicy::firmware_answer(&*service, facts)
            .await
            .expect("answered");
        assert!(
            answer.file.ends_with(".efi"),
            "still the loader: {}",
            answer.file
        );
    }
}

#[tokio::test]
async fn ipxe_that_announces_itself_never_reaches_the_breaker_at_all() {
    // The normal path, asserted on so the backstop stays a backstop: option
    // 175 alone is enough, with no user class.
    let server = Server::boot().await;
    let service = server.service();

    let facts = pxe::pxe::facts::ClientFacts::new(
        mac("18:66:da:10:0b:03"),
        pxe::pxe::arch::ClientArch::X64_UEFI,
        pxe::pxe::facts::Stage::Firmware,
    )
    .with_vendor_class(Some("PXEClient:Arch:00007".into()))
    .with_ipxe_options(true)
    .with_transaction(Some(1))
    .identified(service.ouis());

    let answer = pxe::pxe::dhcp::proxy::BootPolicy::firmware_answer(&*service, facts)
        .await
        .expect("answered");

    assert!(answer.file.ends_with("/boot.ipxe"), "{}", answer.file);
    assert_eq!(answer.reason, "iPXE is asking, so it gets the script");
}

#[tokio::test]
async fn a_machine_is_still_new_when_the_stage_that_picks_an_image_is_reached() {
    // The bug this test exists for, found by running the thing: one boot is
    // several requests. The DHCP offer creates the inventory row, and the
    // script — the only request that picks an image — comes later. When
    // `known` meant "is there a row", it was already false by then, so
    // `known = false` fired at the stage where nothing is chosen and never at
    // the stage where something is. It could not do the one job it is for.
    let server = Server::boot().await;
    let service = server.service();
    let address = "18:66:da:5e:e9:01";

    // 1. The firmware asks. This creates the row.
    let firmware = pxe::pxe::facts::ClientFacts::new(
        mac(address),
        pxe::pxe::arch::ClientArch::X64_UEFI,
        pxe::pxe::facts::Stage::Firmware,
    )
    .with_vendor_class(Some("PXEClient:Arch:00007".into()))
    .with_transaction(Some(1))
    .identified(service.ouis());

    pxe::pxe::dhcp::proxy::BootPolicy::firmware_answer(&*service, firmware)
        .await
        .expect("offered a loader");

    assert!(
        server.hosts().by_mac(mac(address)).await.unwrap().is_some(),
        "the row exists from the first packet, which is the trap"
    );

    // 2. iPXE comes back for its script. This is where the image is chosen,
    //    and the machine has still never booted anything here.
    let script = server.app.get(&server.boot_url(address, "")).await;
    script.assert_ok();

    assert!(
        script.text().contains("Ubuntu 24.04"),
        "a machine that has never booted here should still be new when it \
         matters, and get the installer: {}",
        script.text()
    );

    // 3. And now it has booted, so the next one is not new.
    let second = server.app.get(&server.boot_url(address, "")).await;
    second.assert_ok();
    assert!(
        !second.text().contains("Ubuntu 24.04"),
        "the second boot is not a first boot: {}",
        second.text()
    );
}

/// A booted server for the editor tests. Every server has a token now; the
/// name says what the test is about to do with it.
async fn editable() -> Server {
    Server::boot().await
}

const TEST_TOKEN: &str = "test-token";

/// A write with the token, as the web UI sends it.
async fn write(
    server: &Server,
    method: rainier_framework::http::Method,
    path: &str,
    body: Option<serde_json::Value>,
) -> rainier_framework::testing::TestResponse {
    let mut request = server
        .app
        .request(method, path)
        .header("x-pxe-token", TEST_TOKEN);
    if let Some(body) = body {
        request = request.json(&body);
    }
    request
        .build()
        .pipe(|request| server.app.send(request))
        .await
}

async fn policy(server: &Server) -> serde_json::Value {
    let response = server.app.get("/api/policy").await;
    response.assert_ok();
    response.json()
}

#[tokio::test]
async fn the_policy_comes_from_the_database_rule_by_rule() {
    let server = Server::boot().await;
    let body = policy(&server).await;

    assert_eq!(body["source"], "database");
    assert!(
        body["revision"].as_u64().is_some(),
        "the seeded starter, then the fixture, are revisions: {body}"
    );
    let rules = body["rules"].as_array().unwrap();
    assert!(!rules.is_empty(), "the fixture policy was stored");
    assert!(!body["profiles"].as_array().unwrap().is_empty());

    // Each rule carries its condition tree and the same thing in words.
    let network = rules
        .iter()
        .find(|r| r["name"] == "never-touch-network-gear")
        .unwrap();
    assert!(network["when"]["all"].is_array(), "{network}");
    assert!(
        network["described"]["when"]
            .as_str()
            .unwrap()
            .contains("device_class"),
        "{network}"
    );
}

#[tokio::test]
async fn the_schema_describes_every_fact_an_editor_can_offer() {
    let server = Server::boot().await;
    let schema = server.app.get("/api/policy/schema").await.json();

    let facts = schema["facts"].as_array().unwrap();
    let product = facts.iter().find(|f| f["name"] == "product").unwrap();
    assert_eq!(product["type"], "text");
    assert_eq!(product["known_at"], "ipxe");
    assert!(product["operators"]
        .as_array()
        .unwrap()
        .iter()
        .any(|o| o == "regex"));
    assert!(schema["operators"]["in_subnet"]["label"].is_string());
    assert!(schema["profile_kinds"].as_array().unwrap().len() >= 5);
}

#[tokio::test]
async fn a_rule_can_be_added_changed_toggled_and_removed_and_each_is_a_revision() {
    use rainier_framework::http::Method;
    let server = editable().await;
    let start = policy(&server).await["revision"].as_u64().unwrap();

    let rule = serde_json::json!({
        "name": "storage-nodes-get-arch",
        "priority": 300,
        "when": { "all": [
            { "fact": "product", "op": "glob", "value": ["PowerEdge R7*"] },
            { "not": { "fact": "tag", "op": "has_any", "value": ["hold"] } }
        ] },
        "profile": "arch-r630",
        "tag": ["storage"],
        "set": { "role": "storage" }
    });
    write(
        &server,
        Method::POST,
        "/api/policy/rules",
        Some(rule.clone()),
    )
    .await
    .assert_ok();

    let body = policy(&server).await;
    let stored = body["rules"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["name"] == "storage-nodes-get-arch")
        .unwrap()
        .clone();
    assert_eq!(stored["set"]["role"], "storage");
    assert_eq!(body["revision"].as_u64().unwrap(), start + 1);

    // Replacing it may rename it.
    let mut renamed = rule.clone();
    renamed["name"] = "r7xx-get-arch".into();
    write(
        &server,
        Method::PUT,
        "/api/policy/rules/storage-nodes-get-arch",
        Some(renamed),
    )
    .await
    .assert_ok();
    // A patch changes only what it names; `null` clears.
    write(
        &server,
        Method::PATCH,
        "/api/policy/rules/r7xx-get-arch",
        Some(serde_json::json!({ "priority": 5, "set": null })),
    )
    .await
    .assert_ok();
    write(
        &server,
        Method::POST,
        "/api/policy/rules/r7xx-get-arch/enabled",
        Some(serde_json::json!({ "enabled": false })),
    )
    .await
    .assert_ok();

    let body = policy(&server).await;
    let stored = body["rules"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["name"] == "r7xx-get-arch")
        .unwrap()
        .clone();
    assert_eq!(stored["priority"], 5);
    assert_eq!(stored["enabled"], false);
    assert!(stored["set"].as_object().unwrap().is_empty(), "{stored}");
    assert_eq!(
        stored["profile"], "arch-r630",
        "the patch left the rest alone"
    );

    write(
        &server,
        Method::DELETE,
        "/api/policy/rules/r7xx-get-arch",
        None,
    )
    .await
    .assert_ok();
    assert!(!policy(&server).await["rules"]
        .as_array()
        .unwrap()
        .iter()
        .any(|r| r["name"] == "r7xx-get-arch"));

    let history = server.app.get("/api/policy/revisions").await.json();
    let summaries: Vec<&str> = history["data"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["summary"].as_str().unwrap())
        .collect();
    assert!(summaries[0].contains("removed"), "{summaries:?}");
    assert_eq!(summaries.len() as u64, start + 5, "{summaries:?}");
}

#[tokio::test]
async fn a_change_that_would_not_load_is_refused_and_the_running_policy_is_untouched() {
    use rainier_framework::http::Method;
    let server = editable().await;
    let before = policy(&server).await;

    let refused = write(
        &server,
        Method::POST,
        "/api/policy/rules",
        Some(serde_json::json!({ "name": "x", "profile": "no-such-profile" })),
    )
    .await;
    refused.assert_status(StatusCode::BAD_REQUEST);
    assert!(
        refused.text().contains("no-such-profile"),
        "{}",
        refused.text()
    );

    let refused = write(
        &server,
        Method::POST,
        "/api/policy/rules",
        Some(serde_json::json!({ "name": "bad", "profile": "local",
            "when": { "fact": "product", "op": "regex", "value": "(" } })),
    )
    .await;
    refused.assert_status(StatusCode::BAD_REQUEST);
    assert!(
        refused.text().contains("regular expression"),
        "{}",
        refused.text()
    );

    // A profile still in use cannot be deleted.
    write(&server, Method::DELETE, "/api/policy/profiles/local", None)
        .await
        .assert_status(StatusCode::BAD_REQUEST);

    let after = policy(&server).await;
    assert_eq!(before["document"], after["document"], "nothing was stored");
    assert_eq!(before["revision"], after["revision"]);
}

struct PolicyFile(std::path::PathBuf);

impl PolicyFile {
    async fn new(name: &str) -> Self {
        let file = Self(std::env::temp_dir().join(format!(
            "kindling-policy-{name}-{}.sqlite",
            std::process::id()
        )));
        file.remove();
        let database = file.open().await;
        database
            .statement("PRAGMA journal_mode = WAL")
            .await
            .unwrap();
        pxe::database::migrations::all()
            .run(&database)
            .await
            .unwrap();
        file
    }

    async fn open(&self) -> Database {
        let url = format!("sqlite://{}?mode=rwc", self.0.display());
        Database::new(
            rainier_framework::drivers::sql::SeaOrmExecutor::connect(
                &url,
                &rainier_orm::PoolConfig::default(),
            )
            .await
            .unwrap(),
        )
    }

    async fn store(&self) -> RuleStore {
        let store = RuleStore::database(Arc::new(PolicyRepository::new(self.open().await)));
        store.load().await.unwrap();
        store
    }

    fn remove(&self) {
        for suffix in ["", "-wal", "-shm"] {
            let _ = std::fs::remove_file(format!("{}{suffix}", self.0.display()));
        }
    }
}

impl Drop for PolicyFile {
    fn drop(&mut self) {
        self.remove();
    }
}

async fn set_the_timezone(store: &RuleStore, minutes: i64) {
    store
        .apply(EditMeta::new("a new timezone", "test"), |document| {
            document.settings.timezone_offset_minutes = minutes;
            Ok(())
        })
        .await
        .unwrap();
}

async fn stalling_after<T>(waits: usize, work: impl std::future::Future<Output = T>) -> T {
    let mut work = std::pin::pin!(work);
    let mut waited = 0;
    let early = std::future::poll_fn(|context| match work.as_mut().poll(context) {
        std::task::Poll::Ready(done) => std::task::Poll::Ready(Some(done)),
        std::task::Poll::Pending if waited == waits => std::task::Poll::Ready(None),
        std::task::Poll::Pending => {
            waited += 1;
            std::task::Poll::Pending
        }
    })
    .await;
    if let Some(done) = early {
        done
    } else {
        tokio::time::sleep(std::time::Duration::from_millis(60)).await;
        work.await
    }
}

async fn assert_it_runs_what_is_stored_or_knows_it_does_not(store: &RuleStore, waits: usize) {
    let repository = store.repository().unwrap();
    let newest = repository.latest().await.unwrap().map(|r| r.id);
    if store.revision() == newest {
        assert_eq!(
            store.current().to_document().settings,
            repository.load().await.unwrap().settings,
            "stalled after {waits} waits, running revision {newest:?}"
        );
    }
}

#[tokio::test]
async fn a_slow_reload_never_labels_the_old_policy_with_another_processs_new_revision() {
    let file = PolicyFile::new("two-processes").await;
    let server = file.store().await;
    let command_line = file.store().await;

    for waits in 0..30 {
        command_line.reload().await.unwrap();
        let (reloaded, ()) = tokio::join!(
            stalling_after(waits, server.reload()),
            set_the_timezone(&command_line, waits as i64 + 1),
        );
        reloaded.unwrap();
        assert_it_runs_what_is_stored_or_knows_it_does_not(&server, waits).await;
    }
}

#[tokio::test]
async fn a_slow_reload_never_puts_back_the_policy_a_change_replaced() {
    let file = PolicyFile::new("one-process").await;
    let server = file.store().await;

    for waits in 0..30 {
        let (reloaded, ()) = tokio::join!(
            stalling_after(waits, server.reload()),
            set_the_timezone(&server, waits as i64 + 1),
        );
        reloaded.unwrap();
        assert_eq!(
            server
                .current()
                .to_document()
                .settings
                .timezone_offset_minutes,
            waits as i64 + 1,
            "stalled after {waits} waits"
        );
        assert_it_runs_what_is_stored_or_knows_it_does_not(&server, waits).await;
    }
}

#[tokio::test]
async fn a_write_made_against_an_old_revision_is_refused() {
    // Two operators, one policy: the second save must not silently undo the
    // first.
    use rainier_framework::http::Method;
    let server = editable().await;
    let seen = policy(&server).await["revision"].as_u64().unwrap();

    write(
        &server,
        Method::POST,
        "/api/policy/rules/never-touch-network-gear/enabled",
        Some(serde_json::json!({ "enabled": false })),
    )
    .await
    .assert_ok();

    server
        .app
        .request(
            Method::POST,
            "/api/policy/rules/never-touch-network-gear/enabled",
        )
        .header("x-pxe-token", TEST_TOKEN)
        .header("x-policy-revision", &seen.to_string())
        .json(&serde_json::json!({ "enabled": true }))
        .build()
        .pipe(|request| server.app.send(request))
        .await
        .assert_status(StatusCode::CONFLICT);
}

#[tokio::test]
async fn an_earlier_revision_can_be_restored() {
    use rainier_framework::http::Method;
    let server = editable().await;
    let original = policy(&server).await;
    let first = original["revision"].as_u64().unwrap();

    write(
        &server,
        Method::DELETE,
        "/api/policy/rules/tag-by-subnet",
        None,
    )
    .await
    .assert_ok();
    assert_ne!(policy(&server).await["document"], original["document"]);

    write(
        &server,
        Method::POST,
        &format!("/api/policy/revisions/{first}/restore"),
        None,
    )
    .await
    .assert_ok();
    let restored = policy(&server).await;
    assert_eq!(
        restored["document"], original["document"],
        "the policy is as it was"
    );
    assert!(
        restored["revision"].as_u64().unwrap() > first,
        "and the rollback is itself a revision"
    );
}

#[tokio::test]
async fn renaming_a_profile_carries_every_reference_with_it() {
    use rainier_framework::http::Method;
    let server = editable().await;
    let body = policy(&server).await;
    let local = body["profiles"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["name"] == "local")
        .unwrap()["body"]
        .clone();

    let mut renamed = local.clone();
    renamed["rename_to"] = "disk".into();
    write(
        &server,
        Method::PUT,
        "/api/policy/profiles/local",
        Some(renamed),
    )
    .await
    .assert_ok();

    let document = policy(&server).await["document"].clone();
    assert!(document["profiles"]["disk"].is_object());
    assert!(document["profiles"]["local"].is_null());
    let text = document.to_string();
    assert!(
        !text.contains("\"profile\":\"local\""),
        "no rule or menu still points at the old name: {text}"
    );
}

#[tokio::test]
async fn a_preview_says_which_known_machines_a_rule_would_change() {
    let server = editable().await;
    // A machine the inventory knows.
    let address = "18:66:da:77:88:99";
    server
        .app
        .get(&server.boot_url(address, "&product=OptiPlex%207090"))
        .await
        .assert_ok();

    let preview = server
        .app
        .post(
            "/api/policy/preview",
            &serde_json::json!({ "rule": {
                "name": "optiplexes-get-memtest",
                "priority": 950,
                "when": { "fact": "product", "op": "glob", "value": "OptiPlex*" },
                "profile": "memtest"
            } }),
        )
        .await;
    preview.assert_ok();
    let body = preview.json();
    assert_eq!(body["ok"], true, "{body}");
    assert_eq!(body["fires"], 1, "{body}");
    let row = &body["rows"][0];
    assert_eq!(row["mac"], address);
    assert_eq!(row["after"], "memtest");
    assert_eq!(row["changed"], true);

    // Nothing was stored by asking.
    assert!(!policy(&server).await["rules"]
        .as_array()
        .unwrap()
        .iter()
        .any(|r| r["name"] == "optiplexes-get-memtest"));
}

#[tokio::test]
async fn a_profile_can_be_rendered_before_it_is_saved() {
    let server = Server::boot().await;
    let body = server
        .app
        .post(
            "/api/policy/profiles/render",
            &serde_json::json!({
                "name": "debian",
                "profile": {
                    "kernel": "{{boot}}/debian/linux",
                    "initrd": ["{{boot}}/debian/initrd.gz"],
                    "cmdline": "auto=true hostname={{ var.role }}"
                }
            }),
        )
        .await
        .json();
    assert_eq!(body["ok"], true, "{body}");
    let script = body["script"].as_str().unwrap();
    assert!(script.starts_with("#!ipxe"), "{script}");
    assert!(script.contains("/boot/debian/linux"), "{script}");
}

#[tokio::test]
async fn the_wizard_can_save_and_forget_its_own_templates() {
    use rainier_framework::http::Method;
    let server = editable().await;

    let saved = write(
        &server,
        Method::POST,
        "/api/policy/templates",
        Some(serde_json::json!({
            "name": "Dell servers",
            "category": "who",
            "rule": { "when": { "fact": "vendor", "op": "glob", "value": "Dell*" } }
        })),
    )
    .await;
    saved.assert_ok();
    let id = saved.json()["id"].as_u64().unwrap();

    let list = server.app.get("/api/policy/templates").await.json();
    assert_eq!(list["data"][0]["name"], "Dell servers");

    write(
        &server,
        Method::POST,
        "/api/policy/templates",
        Some(serde_json::json!({
            "name": "broken", "rule": { "when": { "fact": "nope", "op": "is", "value": true } }
        })),
    )
    .await
    .assert_status(StatusCode::BAD_REQUEST);

    write(
        &server,
        Method::DELETE,
        &format!("/api/policy/templates/{id}"),
        None,
    )
    .await
    .assert_status(StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn the_policy_cannot_be_exported_to_or_imported_from_a_file() {
    // The policy lives in the database and only there. A whole-document
    // replace from text, or an export to download, would be a second copy
    // that drifts — so neither is a route any more.
    use rainier_framework::http::Method;
    let server = editable().await;
    let before = policy(&server).await;

    let exported = server.app.get("/api/policy/export?format=toml").await;
    assert!(
        !exported.status().is_success(),
        "there is no export: {}",
        exported.text()
    );

    let replaced = write(
        &server,
        Method::PUT,
        "/api/policy",
        Some(serde_json::json!({ "text": "[profiles.a]\nkind = \"local\"\n" })),
    )
    .await;
    assert!(
        !replaced.status().is_success(),
        "there is no import: {}",
        replaced.text()
    );
    assert_eq!(policy(&server).await["document"], before["document"]);
}

#[tokio::test]
async fn validating_a_document_changes_nothing() {
    // An editor that can only check by saving is one that teaches people to
    // save to find out.
    let server = Server::boot().await;

    server
        .app
        .post(
            "/api/policy/validate",
            &serde_json::json!({
                "document": {
                    "profiles": { "a": { "kind": "local" } },
                    "rules": [ { "name": "r", "profile": "a" } ]
                }
            }),
        )
        .await
        .assert_ok()
        .assert_json_path("ok", true);

    let bad = server
        .app
        .post(
            "/api/policy/validate",
            &serde_json::json!({
                "document": { "rules": [ { "name": "r", "profile": "gone" } ] }
            }),
        )
        .await;
    bad.assert_ok().assert_json_path("ok", false);
    assert!(bad.text().contains("gone"), "{}", bad.text());
}

#[tokio::test]
async fn the_configuration_endpoint_documents_every_setting_and_hides_the_secrets() {
    let server = Server::boot().await;
    let response = server.app.get("/api/config").await;
    response.assert_ok();

    let body = response.json();
    let settings = body["settings"].as_array().expect("a catalogue");
    assert!(settings.len() > 15, "every setting this server reads");

    for setting in settings {
        assert!(
            setting["help"].as_str().unwrap_or("").len() > 40,
            "`{}` should explain itself",
            setting["key"]
        );
    }

    // A token in the file is never echoed back in full.
    let token = settings
        .iter()
        .find(|s| s["key"] == "PXE_API_TOKEN")
        .expect("the token setting");
    assert_eq!(token["kind"], "secret");
}

#[tokio::test]
async fn editing_the_configuration_needs_the_token_and_refuses_a_setting_nobody_reads() {
    let server = editable().await;

    // Without the token: closed, like every other write.
    rainier_framework::http::Request::builder()
        .method(rainier_framework::http::Method::PATCH)
        .uri("/api/config")
        .json(&serde_json::json!({ "changes": { "SERVER_PORT": "9090" } }))
        .build()
        .pipe(|request| server.app.send(request))
        .await
        .assert_unauthorized();

    // With it, a name this server does not read is refused rather than
    // written into the file to sit there doing nothing.
    let refused = server
        .app
        .request(rainier_framework::http::Method::PATCH, "/api/config")
        .header("x-pxe-token", "test-token")
        .json(&serde_json::json!({ "changes": { "PXE_SREVER_IP": "10.0.0.2" } }))
        .build()
        .pipe(|request| server.app.send(request))
        .await;

    refused.assert_status(StatusCode::BAD_REQUEST);
    assert!(
        refused.text().contains("PXE_SREVER_IP"),
        "{}",
        refused.text()
    );
}

/// A tiny helper so the request builder reads left to right.
trait Pipe: Sized {
    fn pipe<T>(self, f: impl FnOnce(Self) -> T) -> T {
        f(self)
    }
}
impl Pipe for rainier_framework::http::Request {}

// --- the live feed -----------------------------------------------------------

/// Everything announced so far, parsed. Publishing is synchronous with the
/// write, so by the time a request has answered its messages are queued.
fn drain(watcher: &mut tokio::sync::broadcast::Receiver<Arc<str>>) -> Vec<serde_json::Value> {
    let mut heard = Vec::new();
    while let Ok(frame) = watcher.try_recv() {
        heard.push(serde_json::from_str(&frame).expect("every frame is JSON"));
    }
    heard
}

#[tokio::test]
async fn the_live_feed_is_served_on_the_http_port() {
    let server = Server::boot().await;
    let sockets = server
        .app
        .resolve::<rainier_framework::websocket::WebSocketRoutes>()
        .expect("socket routes are bound");
    assert!(
        sockets.match_path("/ws/live").is_some(),
        "{:?}",
        sockets.patterns()
    );
}

#[tokio::test]
async fn a_boot_is_announced_as_it_is_recorded() {
    // The feed is fed from the repositories, so a machine arriving over HTTP
    // is announced without the boot controller knowing a browser exists.
    let server = Server::boot().await;
    let live = server
        .app
        .resolve::<pxe::app::services::LiveFeed>()
        .expect("the feed");
    let mut watcher = live.subscribe();
    let address = "18:66:da:77:88:99";

    server
        .app
        .get(&server.boot_url(address, "&product=OptiPlex%207090"))
        .await
        .assert_ok();

    let heard = drain(&mut watcher);
    let hosts: Vec<_> = heard.iter().filter(|m| m["type"] == "host").collect();
    let events: Vec<_> = heard.iter().filter(|m| m["type"] == "event").collect();

    assert!(
        !hosts.is_empty(),
        "the new machine was announced: {heard:?}"
    );
    assert_eq!(hosts.last().unwrap()["data"]["mac"], address);
    assert_eq!(
        hosts.last().unwrap()["data"]["boot_count"],
        1,
        "the last word is the counted boot"
    );

    assert_eq!(events.len(), 1, "one script, one row: {heard:?}");
    assert_eq!(events[0]["data"]["kind"], "script");
    assert!(
        events[0]["data"]["id"].is_number(),
        "with the id the database gave it"
    );
}

#[tokio::test]
async fn an_operator_s_change_is_announced_and_the_token_never_is() {
    let server = editable().await;
    let live = server
        .app
        .resolve::<pxe::app::services::LiveFeed>()
        .expect("the feed");
    let address = "18:66:da:12:34:56";
    server
        .app
        .get(&server.boot_url(address, ""))
        .await
        .assert_ok();

    let mut watcher = live.subscribe();

    server
        .app
        .request(
            rainier_framework::http::Method::POST,
            &format!("/api/hosts/{address}/pin"),
        )
        .header("x-pxe-token", TEST_TOKEN)
        .json(&serde_json::json!({ "profile": "memtest" }))
        .build()
        .pipe(|request| server.app.send(request))
        .await
        .assert_ok();

    server
        .app
        .request(
            rainier_framework::http::Method::DELETE,
            &format!("/api/hosts/{address}"),
        )
        .header("x-pxe-token", TEST_TOKEN)
        .build()
        .pipe(|request| server.app.send(request))
        .await;

    server
        .app
        .request(rainier_framework::http::Method::POST, "/api/rules/reload")
        .header("x-pxe-token", TEST_TOKEN)
        .build()
        .pipe(|request| server.app.send(request))
        .await
        .assert_ok();

    let heard = drain(&mut watcher);
    let kinds: Vec<&str> = heard.iter().map(|m| m["type"].as_str().unwrap()).collect();
    assert_eq!(kinds, ["host", "host.forgotten", "policy"], "{heard:?}");
    assert_eq!(
        heard[0]["data"]["pinned_profile"], "memtest",
        "the row as it now is"
    );
    assert_eq!(heard[2]["data"]["reloaded"], true);

    // Watching needs no token, so nothing announced may contain one.
    for message in &heard {
        assert!(
            !message.to_string().contains(TEST_TOKEN),
            "the token leaked: {message}"
        );
    }
}

// --- who may ask for a machine's script -------------------------------------

/// A script request from an address, as the HTTP server would hand it over.
async fn script_from(
    server: &Server,
    address: &str,
    source: Option<&str>,
) -> rainier_framework::testing::TestResponse {
    let mut request = rainier_framework::http::Request::builder()
        .method(rainier_framework::http::Method::GET)
        .uri(server.boot_url(address, ""))
        .build();
    if let Some(source) = source {
        request = request.with_extension(rainier_framework::http::ClientIp(
            source.parse().expect("an address"),
        ));
    }
    server.app.send(request).await
}

/// The machine's half of a DHCP exchange, as the proxy reads it: it accepted
/// `leased`.
async fn dhcp_exchange(server: &Server, address: &str, leased: &str) {
    let service = server.service();
    let facts = pxe::pxe::facts::ClientFacts::new(
        mac(address),
        pxe::pxe::arch::ClientArch::X64_UEFI,
        pxe::pxe::facts::Stage::Firmware,
    )
    .with_vendor_class(Some("PXEClient:Arch:00007".into()))
    .with_user_class(Some("iPXE".into()))
    .with_transaction(Some(7))
    .with_dhcp_addresses(vec![leased.parse().expect("an address")])
    .identified(service.ouis());

    pxe::pxe::dhcp::proxy::BootPolicy::firmware_answer(&*service, facts).await;
}

#[tokio::test]
async fn a_script_request_from_somewhere_else_gets_the_default_and_changes_nothing() {
    // The machine in the query string is a claim. Believed from anywhere, it
    // lets anything that reaches the port read a machine's script, spend its
    // one-shot and rewrite its inventory row.
    let server = Server::checking_sources().await;
    let address = "18:66:da:5e:c0:01";

    dhcp_exchange(&server, address, "10.0.0.50").await;
    server
        .hosts()
        .pin(mac(address), Some("memtest"))
        .await
        .unwrap();
    server
        .hosts()
        .set_once(mac(address), Some("shell"))
        .await
        .unwrap();
    let before = server.hosts().by_mac(mac(address)).await.unwrap().unwrap();

    for elsewhere in [Some("10.0.0.99"), Some("192.0.2.7"), None] {
        let answer = script_from(&server, address, elsewhere).await;
        answer.assert_ok().assert_contains("#!ipxe");
        assert!(
            answer.text().contains("kindling netboot"),
            "the default profile — the menu — is what a stranger is shown: {}",
            answer.text()
        );
        assert!(
            !answer.text().contains("Dropping to a shell"),
            "not the one-shot: {}",
            answer.text()
        );
    }

    let after = server.hosts().by_mac(mac(address)).await.unwrap().unwrap();
    assert_eq!(
        after.once_profile.as_deref(),
        Some("shell"),
        "the one-shot is still waiting for the machine it was set for"
    );
    assert_eq!(after.boot_count, before.boot_count, "nothing booted");
    assert_eq!(after.last_ip, before.last_ip, "the row was not rewritten");
    assert_eq!(after.last_profile, before.last_profile);
    assert_eq!(after.tags.0, before.tags.0);

    // And the machine itself, from the address it was given, gets its
    // one-shot and spends it.
    let own = script_from(&server, address, Some("10.0.0.50")).await;
    own.assert_ok().assert_contains("Dropping to a shell");
    let spent = server.hosts().by_mac(mac(address)).await.unwrap().unwrap();
    assert_eq!(spent.once_profile, None);
    assert_eq!(spent.boot_count, before.boot_count + 1);
}

#[tokio::test]
async fn a_claimed_address_nobody_has_seen_creates_no_machine_and_runs_no_rule() {
    let server = Server::checking_sources().await;
    let address = "18:66:da:5e:c0:02";

    // The fixture images any machine that has never booted here. Somebody
    // typing a hardware address into a URL is not such a machine.
    let answer = script_from(&server, address, Some("10.0.0.99")).await;
    answer.assert_ok();
    assert!(
        !answer.text().contains("autoinstall"),
        "no rule ran, so this is the menu and not the installer: {}",
        answer.text()
    );
    assert!(
        server.hosts().by_mac(mac(address)).await.unwrap().is_none(),
        "and the inventory did not gain a row"
    );

    // It is in the boot log, so a real machine wrongly refused can be found.
    let log = server.app.get("/api/events").await.json().to_string();
    assert!(
        log.contains("not an address this machine used during DHCP"),
        "{log}"
    );
}

#[tokio::test]
async fn an_address_vouches_only_for_the_machine_seen_at_it() {
    // Having an address on the network is not a licence to be any machine.
    let server = Server::checking_sources().await;
    let (victim, attacker) = ("18:66:da:5e:c0:03", "18:66:da:5e:c0:04");

    dhcp_exchange(&server, victim, "10.0.0.50").await;
    dhcp_exchange(&server, attacker, "10.0.0.66").await;
    server
        .hosts()
        .pin(mac(victim), Some("memtest"))
        .await
        .unwrap();

    let answer = script_from(&server, victim, Some("10.0.0.66")).await;
    answer.assert_ok();
    assert!(
        !answer.text().contains("memtest.efi"),
        "the pin is the victim's: {}",
        answer.text()
    );
}

#[tokio::test]
async fn the_check_can_be_turned_off_for_a_network_it_cannot_work_on() {
    let server = Server::with(&[("PXE_BOOT_VERIFY_SOURCE", "false")])
        .await
        .authenticated();
    assert!(!server.service().verifies_source());
    assert!(Server::checking_sources().await.service().verifies_source());

    // And with the DHCP listener off there is nothing to check against, so it
    // is off rather than refusing every machine.
    let no_dhcp = Server::with(&[("PXE_DHCP_ENABLED", "false")]).await;
    assert!(!no_dhcp.service().verifies_source());
}

// --- two writers and one machine ----------------------------------------------

#[tokio::test]
async fn tagging_a_machine_does_not_bring_back_a_one_shot_it_has_used() {
    let server = Server::boot().await;
    let address = "52:54:00:aa:00:01";
    server
        .app
        .get(&server.boot_url(address, ""))
        .await
        .assert_ok();
    let hosts = server.hosts();
    hosts.set_once(mac(address), Some("shell")).await.unwrap();

    // An operator's request reads the row. Before it writes, the machine boots
    // and somebody else pins it.
    let mut read_before = hosts.by_mac(mac(address)).await.unwrap().unwrap();
    server
        .app
        .get(&server.boot_url(address, ""))
        .await
        .assert_ok()
        .assert_contains("shell");
    hosts.pin(mac(address), Some("memtest")).await.unwrap();
    read_before.add_tag("lab");
    hosts.save_tags(&read_before).await.unwrap();

    let after = hosts.by_mac(mac(address)).await.unwrap().unwrap();
    assert_eq!(after.once_profile, None, "the one-shot stays used");
    assert_eq!(after.pinned_profile.as_deref(), Some("memtest"));
    assert_eq!(after.boot_count, 2);
    assert!(after.tags.0.contains(&"lab".to_string()));
}

#[tokio::test]
async fn boots_at_the_same_moment_are_all_counted() {
    let server = Server::boot().await;
    let address = "52:54:00:aa:00:02";
    server
        .app
        .get(&server.boot_url(address, ""))
        .await
        .assert_ok();
    let hosts = server.hosts();

    let at = chrono::Utc::now();
    let boot = || hosts.record_boot(mac(address), Some("menu"), at);
    let (a, b, c) = tokio::join!(boot(), boot(), boot());
    a.and(b).and(c).unwrap();

    let after = hosts.by_mac(mac(address)).await.unwrap().unwrap();
    assert_eq!(after.boot_count, 4);
    assert_eq!(after.last_profile.as_deref(), Some("menu"));
}
