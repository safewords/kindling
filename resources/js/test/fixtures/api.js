// What the server answers, in the shapes its handlers in src/app/http/controllers write.
// Everything is made up: addresses are 02:00:00:… and 192.0.2.…, which belong to nobody.
import { ok } from "../../../../.storybook/kit/mockApi.js";
import schemaJson from "./schema.json";

const MINUTE = 60_000;
export const ago = (minutes) => new Date(Date.now() - minutes * MINUTE).toISOString();
/** A new copy each time, so one story's change is not the next one's starting point. */
const copy = (value) => JSON.parse(JSON.stringify(value));

export const schema = () => copy(schemaJson);

// --- machines ---

export const host = (changes = {}) => ({
  mac: "02:00:00:11:22:01",
  hostname: "lab-01",
  vendor: "Example Computers",
  device_class: "physical",
  arch: "x64-uefi",
  uuid: "00000000-0000-4000-8000-000000000001",
  manufacturer: "Example Computers",
  product: "Tower 100",
  serial: "EXAMPLE1",
  asset: "ASSET-0001",
  last_ip: "192.0.2.51",
  tags: ["lab"],
  pinned_profile: null,
  once_profile: null,
  last_profile: "ubuntu-2404",
  boot_count: 4,
  first_seen: ago(60 * 24 * 40),
  last_seen: ago(3),
  ...changes,
});

export const hosts = () => [
  host(),
  host({ mac: "02:00:00:11:22:02", hostname: "lab-02", tags: ["lab", "hold"], pinned_profile: "local-disk", last_profile: "local-disk", last_seen: ago(65) }),
  host({ mac: "02:00:00:11:22:03", hostname: null, product: "Rack 200", vendor: "Sample Servers", device_class: "virtual", tags: [], once_profile: "rescue", last_seen: ago(60 * 26) }),
  host({ mac: "02:00:00:11:22:04", hostname: null, product: null, vendor: null, device_class: "network", arch: "arm64-uefi", tags: [], last_profile: null, boot_count: 0, last_seen: ago(60 * 24 * 9) }),
];

export const hostList = (data = hosts(), total = data.length) => ({ data, total, current_page: 1, per_page: 500 });

export const facets = () => ({
  tags: [{ name: "lab", count: 2 }, { name: "hold", count: 1 }],
  vendors: [{ name: "Example Computers", count: 2 }, { name: "Sample Servers", count: 1 }],
  arches: [{ name: "x64-uefi", count: 3 }, { name: "arm64-uefi", count: 1 }],
});

export const event = (changes = {}) => ({
  id: 100,
  mac: "02:00:00:11:22:01",
  at: ago(3),
  kind: "script",
  arch: "x64-uefi",
  profile: "ubuntu-2404",
  source: "rule",
  rule: "install-new-machines",
  detail: "served the script for `ubuntu-2404`",
  client_ip: "192.0.2.51",
  ...changes,
});

export const events = () => [
  event(),
  event({ id: 99, at: ago(4), kind: "tftp", profile: null, source: null, rule: null, detail: "ipxe.efi (1048576 bytes)" }),
  event({ id: 98, at: ago(4), kind: "offer", detail: "offered ipxe.efi" }),
  event({ id: 97, mac: "ip:192.0.2.77", at: ago(20), kind: "refused", profile: null, source: null, rule: null, detail: "pxelinux.cfg/default: not found" }),
  event({ id: 96, mac: "02:00:00:11:22:04", at: ago(60 * 5), kind: "http", profile: null, source: "none", rule: null, detail: "GET /boot/ipxe.efi" }),
];

export const status = (changes = {}) => ({
  status: "ok",
  rules: { source: "the database", revision: 12, loaded_at: ago(50), rules: 3, profiles: 5, last_reload_error: null },
  inventory: { status: "ok", hosts: 4 },
  inventory_error: null,
  version: "0.1.0",
  ...changes,
});

// --- policy ---

export const rule = (changes = {}) => ({
  name: "install-new-machines",
  description: "Anything that has never booted here is installed, once.",
  enabled: true,
  priority: 100,
  when: { all: [{ fact: "known", op: "is", value: false }, { fact: "device_class", op: "in", value: ["physical", "virtual"] }] },
  unless: { all: [{ fact: "tag", op: "has_any", value: ["no-install"] }] },
  profile: "ubuntu-2404",
  tag: ["provisioned"],
  remove_tags: [],
  set: {},
  stop: null,
  stops: true,
  described: {
    when: "Has booted here before is no and Device class is one of physical | virtual",
    unless: "Tags include any of no-install",
  },
  ...changes,
});

export const rules = () => [
  rule({
    name: "classify-storage",
    description: null,
    priority: 500,
    when: { all: [{ fact: "product", op: "glob", value: ["Rack 2*"] }] },
    unless: null,
    profile: null,
    tag: ["rack"],
    remove_tags: ["lab"],
    set: { role: "storage" },
    stops: false,
    described: { when: "Product / model matches Rack 2*", unless: null },
  }),
  rule(),
  rule({
    name: "reimage-overnight",
    description: null,
    enabled: false,
    priority: 90,
    when: { all: [{ fact: "tag", op: "has_any", value: ["reimage"] }, { fact: "time", op: "between", value: ["22:00", "06:00"] }] },
    unless: null,
    tag: [],
    described: { when: "Tags include any of reimage and Time of day is between 22:00 and 06:00", unless: null },
  }),
];

export const profile = (changes = {}) => ({
  name: "ubuntu-2404",
  label: "Ubuntu 24.04, unattended install",
  kind: "kernel",
  body: {
    kind: "kernel",
    label: "Ubuntu 24.04, unattended install",
    description: "Wipes the disk.",
    kernel: "{{boot}}/images/ubuntu/vmlinuz",
    initrd: ["{{boot}}/images/ubuntu/initrd"],
    cmdline: "autoinstall ip=dhcp",
  },
  used_by: ["install-new-machines", "reimage-overnight"],
  in_menus: ["menu"],
  is_default: false,
  ...changes,
});

export const profiles = () => [
  profile({ name: "local-disk", label: "Boot the local disk", kind: "local", body: { kind: "local", label: "Boot the local disk" }, used_by: [], is_default: true }),
  profile({
    name: "menu",
    label: "Choose at the machine",
    kind: "menu",
    body: { kind: "menu", label: "Choose at the machine", entries: [{ profile: "local-disk", label: "Disk", key: "d" }, { profile: "ubuntu-2404" }], timeout: 30, default: "local-disk" },
    used_by: [],
    in_menus: [],
  }),
  profile({ name: "rescue", label: "Rescue shell", kind: "script", body: { kind: "script", label: "Rescue shell", script: "#!ipxe\nshell\n", bootfile: { bios: "pxelinux.0" } }, used_by: [], in_menus: [] }),
  profile(),
];

export const policy = (changes = {}) => ({
  source: "the database",
  revision: 12,
  last_change: { id: 12, created_at: ago(50), summary: "Rule install-new-machines changed", actor: "web", rules: 3, profiles: 4 },
  loaded_at: ago(50),
  last_error: null,
  settings: { default_profile: "local-disk", timezone_offset_minutes: 0 },
  bootloaders: { bios: "undionly.kpxe", "x64-uefi": "ipxe.efi" },
  rules: rules(),
  profiles: profiles(),
  document: {},
  ...changes,
});

/** What every change to the policy is answered with. */
export const written = (changes = {}) => ({ saved: true, changed: true, revision: 13, change: null, rules: 3, profiles: 4, loaded_at: ago(0), ...changes });

export const revisions = () => ({
  current: 12,
  data: [
    { id: 12, created_at: ago(50), summary: "Rule install-new-machines changed", actor: "web", rules: 3, profiles: 4 },
    { id: 11, created_at: ago(60 * 30), summary: "Profile rescue added", actor: "cli", rules: 3, profiles: 4 },
    { id: 10, created_at: ago(60 * 80), summary: "Rule classify-storage added", actor: "web", rules: 1, profiles: 1 },
  ],
});

export const template = (changes = {}) => ({
  id: 7,
  name: "Night installs",
  description: "Only between ten and six.",
  category: "custom",
  rule: { when: { all: [{ fact: "time", op: "between", value: ["22:00", "06:00"] }] } },
  updated_at: ago(60 * 24),
  ...changes,
});

/** `POST /api/rules/test` */
export const decision = (changes = {}, extra = {}) => ({
  facts: {},
  decision: {
    profile: "ubuntu-2404",
    source: "rule",
    reason: "`install-new-machines` matched: this machine has never booted here.",
    tags: ["provisioned"],
    removed_tags: [],
    vars: {},
    matched: ["install-new-machines"],
    used_default: false,
    ...changes,
  },
  trace: [
    { rule: "classify-storage", outcome: "no-match", field: "product", detail: "product is Tower 100, not Rack 2*" },
    { rule: "install-new-machines", outcome: "matched", profile: "ubuntu-2404", superseded: false, stopped: true },
    { rule: "reimage-overnight", outcome: "disabled" },
  ],
  firmware: { file: "ipxe.efi", over_http: false, reason: "x64 UEFI" },
  script: "#!ipxe\nkernel http://192.0.2.10/boot/images/ubuntu/vmlinuz autoinstall ip=dhcp\nboot\n",
  ...extra,
});

/** `POST /api/policy/preview` */
export const impact = (changes = {}) => ({
  ok: true,
  hosts: 4,
  fires: 3,
  changes: 2,
  rows: [
    impactRow({ mac: "02:00:00:11:22:01", hostname: "lab-01", before: "local-disk", after: "ubuntu-2404", fires: true, changed: true }),
    impactRow({ mac: "02:00:00:11:22:02", hostname: null, product: "Rack 200", before: "local-disk", after: "local-disk", fires: true, overridden: true }),
    impactRow({ mac: "02:00:00:11:22:03", hostname: null, product: null, vendor: "Sample Servers", before: null, after: null, fires: true }),
    impactRow({ mac: "02:00:00:11:22:04", hostname: null, product: null, vendor: "Sample Servers", before: "rescue", after: null, changed: true }),
  ],
  ...changes,
});
const impactRow = (changes) => ({
  vendor: "Example Computers",
  product: "Tower 100",
  tags: [],
  source: "rule",
  reason: "",
  fires: false,
  changed: false,
  overridden: false,
  adds_tags: [],
  removes_tags: [],
  vars: {},
  ...changes,
});

export const focus = (changes = {}) => ({ position: 1, of: 4, rule: "new-rule", after: "classify-storage", before: "install-new-machines", ...changes });

// --- configuration ---

const setting = (key, section, label, kind, value, changes = {}) => ({
  key,
  section,
  label,
  kind,
  default: "detected",
  help: "What it is for, and what goes wrong when it is wrong.",
  path: `server.${key.toLowerCase()}`,
  value,
  redacted: false,
  ...changes,
});

const FILE = `[server]
ip = "192.0.2.10"

[api]
token = "example-token-for-stories"
`;

export const config = (changes = {}) => ({
  path: "/etc/kindling/kindling.toml",
  exists: true,
  text: FILE,
  sections: [{ name: "Where machines reach this server" }, { name: "Access and storage" }],
  settings: [
    setting("PXE_SERVER_IP", "Where machines reach this server", "Server address", "address", "192.0.2.10", { path: "server.ip" }),
    setting("PXE_TFTP_PORT", "Where machines reach this server", "TFTP port", "integer", null, { default: "69", path: "tftp.port" }),
    setting("PXE_DHCP_ENABLED", "Where machines reach this server", "Answer DHCP", "boolean", "true", { default: "true", path: "dhcp.enabled" }),
    setting("PXE_API_TOKEN", "Access and storage", "API token", "secret", "ex…••••", { redacted: true, default: "(unset: the management API is closed)", path: "api.token" }),
    setting("APP_KEY", "Access and storage", "Application key", "secret", null, { default: "(generated per start)", path: "app.key" }),
    setting("LOG_FORMAT", "Access and storage", "Log format", "choice", null, { default: "auto", choices: ["auto", "json", "pretty"], path: "log.format" }),
  ],
  running: { server_ip: "192.0.2.10", http_base: "http://192.0.2.10", tftp_port: 69, dhcp_enabled: true, api_token_set: true },
  note: "Configuration is read at startup.",
  ...changes,
});

// --- the whole server ---

/** Answers for everything the interface asks. A story gives only what is different about it. */
export const server = () => ({
  "GET /api/status": () => ok(status()),
  "GET /api/hosts": () => ok(hostList()),
  "GET /api/hosts/:mac": ({ params }) => ok({ host: host({ mac: params.mac }), events: events().filter((e) => e.mac === "02:00:00:11:22:01") }),
  "GET /api/events": () => ok({ data: events() }),
  "GET /api/facets": () => ok(facets()),
  "POST /api/hosts/:mac/pin": ({ params, body }) => ok({ mac: params.mac, pinned_profile: body.profile }),
  "DELETE /api/hosts/:mac/pin": ({ params }) => ok({ mac: params.mac, pinned_profile: null }),
  "POST /api/hosts/:mac/once": ({ params, body }) => ok({ mac: params.mac, once_profile: body.profile }),
  "DELETE /api/hosts/:mac/once": ({ params }) => ok({ mac: params.mac, once_profile: null }),
  "POST /api/hosts/:mac/tags": ({ params, body }) => ok({ mac: params.mac, tags: body.add }),
  "DELETE /api/hosts/:mac": () => ({ status: 204 }),
  "POST /api/hosts/bulk": ({ body }) => ok({ changed: body.macs.length, total: body.macs.length, results: body.macs.map((mac) => ({ mac, ok: true })) }),

  "GET /api/policy": () => ok(policy()),
  "GET /api/policy/schema": () => ok(schema()),
  "POST /api/policy/validate": () => ok({ ok: true, rules: 4, profiles: 4, focus: focus() }),
  "POST /api/policy/preview": () => ok(impact()),
  "POST /api/policy/rules": () => ok(written()),
  "PUT /api/policy/rules/:name": () => ok(written()),
  "DELETE /api/policy/rules/:name": () => ok(written()),
  "POST /api/policy/rules/:name/enabled": () => ok(written()),
  "POST /api/policy/rules/reorder": () => ok(written()),
  "PUT /api/policy/profiles/:name": () => ok(written()),
  "DELETE /api/policy/profiles/:name": () => ok(written()),
  "POST /api/policy/profiles/render": () => ok({ ok: true, script: "#!ipxe\necho Hello from 02:00:00:11:22:33\n", problems: [], mac: "02:00:00:11:22:33" }),
  "PUT /api/policy/settings": () => ok(written()),
  "PUT /api/policy/bootloaders/:arch": () => ok(written()),
  "GET /api/policy/revisions": () => ok(revisions()),
  "GET /api/policy/revisions/:id": ({ params }) => ok({ ...revisions().data[0], id: Number(params.id), document: { settings: {}, rules: [], profiles: {} } }),
  "POST /api/policy/revisions/:id/restore": () => ok(written()),
  "GET /api/policy/templates": () => ok({ data: [] }),
  "POST /api/policy/templates": ({ body }) => ok(template({ ...body, id: 8 })),
  "DELETE /api/policy/templates/:id": () => ({ status: 204 }),
  "POST /api/rules/test": () => ok(decision()),

  "GET /api/config": () => ok(config()),
  "POST /api/config/validate": () => ok({ ok: true }),
  "PUT /api/config": () => ok({ saved: true, changed: ["(file)"], restart_required: true, note: "" }),
  "PATCH /api/config": ({ body }) => ok({ saved: true, changed: Object.keys(body.changes), restart_required: true, note: "" }),
});
