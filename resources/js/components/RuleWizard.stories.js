import { expect, fn, screen, waitFor, within } from "storybook/test";
import { fail, never, offline, ok, requests } from "../../../.storybook/kit/mockApi.js";
import { focus, impact, policy, profiles, rule, template } from "../test/fixtures/api.js";
import RuleWizard from "./RuleWizard.vue";

export default {
  title: "Policy/RuleWizard",
  component: RuleWizard,
  args: { rule: null, seed: null, policy: policy(), onSave: fn(), onClose: fn(), onNewProfile: fn(), onReload: fn() },
};

const step = (name) => screen.getByRole("button", { name: new RegExp(`^\\d ${name}`) });
const press = (name) => screen.getByRole("button", { name });
const sent = (path) => requests.filter((r) => r.path === path);

/** A new rule from a starter, through every step to Save. */
export const New = {
  play: async ({ userEvent, args }) => {
    await userEvent.click(await screen.findByRole("button", { name: /^Install new machines/ }));
    // The button that was pressed has gone, so the step has the keyboard.
    await waitFor(() => expect(screen.getByRole("group", { name: "Which machines" })).toHaveFocus());
    await expect(step("Which machines")).toHaveAttribute("aria-current", "step");
    // No name yet is something still to do, not a problem to be told about in red.
    await waitFor(() => expect(screen.getByText("Name the rule on “Name & order” to save it.")).toBeVisible());
    await expect(press("Add the rule")).toBeDisabled();

    await userEvent.click(press("Next"));
    await userEvent.selectOptions(screen.getByLabelText("Boot"), "ubuntu-2404");
    await expect(screen.getByText("Wipes the disk.")).toBeVisible();
    await userEvent.type(screen.getByRole("textbox", { name: /^Add tags/ }), "night{Enter}");
    await userEvent.type(screen.getByRole("textbox", { name: /^Remove tags/ }), "reimage{Enter}");
    await userEvent.click(press("+ variable"));
    await userEvent.type(screen.getByLabelText("Variable 1: name"), "role");
    await userEvent.type(screen.getByLabelText("Variable 1: value"), "storage");
    await userEvent.click(press("+ variable"));
    await userEvent.click(press("Remove variable 2"));
    await userEvent.click(press("carry on to later rules"));

    await userEvent.click(press("Next"));
    await expect(screen.getByRole("checkbox", { name: "Except when…" })).toBeChecked();
    await userEvent.click(press("+ overnight window"));
    await userEvent.click(press("+ weekends only"));
    await userEvent.click(press("+ weekdays only"));
    await userEvent.click(press("+ at most 3 attempts"));

    await userEvent.click(press("Next"));
    await userEvent.type(screen.getByLabelText("Name"), "night-installs");
    await userEvent.type(screen.getByLabelText("Why this rule exists"), "Installs only while nobody is working.");
    await expect(await screen.findByText(/night-installs ← here/)).toBeVisible();

    await userEvent.click(press("Next"));
    await expect(await screen.findByText(/would boot something different next time/)).toHaveTextContent("2 machines would");
    await userEvent.click(press("Back"));
    await userEvent.click(press("Next"));
    await waitFor(() => expect(press("Add the rule")).toBeEnabled());
    await userEvent.click(press("Add the rule"));

    await expect(args.onSave).toHaveBeenCalledWith({
      name: "night-installs",
      description: "Installs only while nobody is working.",
      enabled: true,
      priority: 100,
      when: {
        all: [
          { fact: "known", op: "is", value: false },
          { fact: "device_class", op: "in", value: ["physical", "virtual"] },
          { fact: "time", op: "between", value: ["22:00", "06:00"] },
          { fact: "weekday", op: "in", value: ["weekend"] },
          { fact: "weekday", op: "in", value: ["weekday"] },
          { fact: "boot_count", op: "lte", value: 2 },
        ],
      },
      unless: { all: [{ fact: "tag", op: "has_any", value: ["no-install"] }] },
      profile: "ubuntu-2404",
      tag: ["provisioned", "night"],
      remove_tags: ["reimage"],
      set: { role: "storage" },
      stop: false,
    });
  },
};

/** Looking at a starter and closing asks nothing. */
export const ChangeOfMind = {
  play: async ({ userEvent, args }) => {
    await userEvent.click(await screen.findByRole("button", { name: /^Catch-all/ }));
    await userEvent.click(press("Back"));
    await userEvent.click(press("Cancel"));
    await expect(args.onClose).toHaveBeenCalledOnce();
  },
};

/** Work is asked about, and a second starter does not make the first one's work forgotten. */
export const UnsavedWork = {
  play: async ({ userEvent, args }) => {
    await userEvent.click(await screen.findByRole("button", { name: /^Blank rule/ }));
    await userEvent.click(press("+ condition"));
    await userEvent.click(step("Start"));
    await userEvent.click(press(/^A vendor/));
    await userEvent.click(press("Cancel"));
    await expect(screen.getByText(/Close without saving\?/)).toBeVisible();
    await expect(args.onClose).not.toHaveBeenCalled();
  },
};

/** An edit has no first step. */
export const Edit = {
  args: { rule: rule() },
  play: async ({ userEvent, args }) => {
    await expect(screen.queryByRole("button", { name: "Back" })).not.toBeInTheDocument();
    await userEvent.click(step("Exceptions"));
    await userEvent.click(screen.getByRole("checkbox", { name: "Except when…" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Except when…" }));
    await userEvent.click(step("Name & order"));

    // Pressing a rule puts this one just before it.
    await userEvent.click(press(/reimage-overnight/));
    await expect(screen.getByLabelText("Priority")).toHaveValue(295);
    await userEvent.click(press(/classify-storage/));
    await expect(screen.getByLabelText("Priority")).toHaveValue(510);
    await userEvent.click(screen.getByRole("checkbox", { name: "Enabled" }));
    await waitFor(() => expect(press("Save")).toBeEnabled());
    await userEvent.click(press("Save"));
    await expect(args.onSave.mock.lastCall[0]).toMatchObject({
      name: "install-new-machines",
      enabled: false,
      priority: 510,
      unless: { any: [{ fact: "tag", op: "has_any", value: ["hold"] }] },
    });
    await waitFor(() => expect(sent("/api/policy/validate").at(-1)?.body.original).toBe("install-new-machines"));
  },
};

/** Two rules one apart: there is no room between them, so this one goes above by one. */
export const NoRoomBetween = {
  args: { rule: rule(), policy: policy({ rules: [rule({ name: "first", priority: 11 }), rule({ name: "second", priority: 10 }), rule()] }) },
  play: async ({ userEvent }) => {
    await userEvent.click(step("Name & order"));
    await userEvent.click(press(/second/));
    await expect(screen.getByLabelText("Priority")).toHaveValue(11);
  },
};

/** "Any of these" and also at night: the hours are added around it, not as one more of them. */
export const HoursAroundAnyOf = {
  args: { rule: rule({ unless: null }) },
  play: async ({ userEvent, args }) => {
    await waitFor(() => expect(press("Save")).toBeEnabled());
    await userEvent.click(step("Which machines"));
    await userEvent.click(press("any of"));
    await userEvent.click(step("Exceptions"));
    await userEvent.click(press("+ overnight window"));
    await userEvent.click(screen.getByRole("checkbox", { name: "Except when…" }));
    await userEvent.click(within(screen.getByRole("group", { name: "Exceptions" })).getAllByRole("button", { name: "all of" })[0]);
    await userEvent.click(press("Save"));
    const saved = args.onSave.mock.lastCall[0];
    await expect(saved.when).toEqual({ all: [{ any: rule().when.all }, { fact: "time", op: "between", value: ["22:00", "06:00"] }] });
    await expect(saved.unless).toHaveProperty("all");
  },
};

/** Conditions written elsewhere, a single test and a `not`, are kept when nobody opens their steps. */
export const WrittenElsewhere = {
  args: {
    rule: rule({ when: { fact: "time", op: "between", value: "22:00-06:00" }, unless: { not: { fact: "known", op: "is", value: "yes" } }, profile: null, tag: ["lab"], stop: true }),
  },
  play: async ({ userEvent, args }) => {
    await waitFor(() => expect(press("Save")).toBeEnabled());
    await userEvent.click(press("Save"));
    await expect(args.onSave.mock.lastCall[0]).toMatchObject({
      when: { all: [{ fact: "time", op: "between", value: ["22:00", "06:00"] }] },
      unless: { all: [{ not: { fact: "known", op: "is", value: true } }] },
    });
  },
};

export const Duplicate = {
  args: { seed: rule() },
  play: async ({ userEvent }) => {
    await userEvent.click(step("Name & order"));
    await expect(screen.getByLabelText("Name")).toHaveValue("install-new-machines-copy");
  },
};

/** A half-typed value is saved with the click that leaves its box, not lost with the click. */
export const SavingStraightFromABox = {
  args: { rule: rule({ when: { all: [{ fact: "product", op: "glob", value: ["Tower*"] }] } }) },
  play: async ({ userEvent, args }) => {
    await waitFor(() => expect(press("Save")).toBeEnabled());
    await userEvent.type(screen.getByRole("textbox", { name: /^Product/ }), "Rack*");
    await userEvent.click(press("Save"));
    await expect(args.onSave.mock.lastCall[0].when.all[0].value).toEqual(["Tower*", "Rack*"]);
  },
};

/** What the rule would change, on machines that are known. */
export const Review = {
  args: { rule: rule({ set: { role: "web" }, remove_tags: ["lab"], enabled: false }) },
  play: async ({ userEvent }) => {
    await userEvent.click(step("Review"));
    const table = within(await screen.findByRole("region", { name: "Machines this rule affects" }));
    await expect(table.getByText("02:00:00:11:22:01").closest("tr")).toHaveTextContent("local-disk → ubuntu-2404");
    await expect(table.getByText("02:00:00:11:22:02").closest("tr")).toHaveTextContent("pinned, so rules do not decide it");
    await expect(table.getByText("02:00:00:11:22:03").closest("tr")).toHaveTextContent("nothing");
    await expect(table.getByText("02:00:00:11:22:04").closest("tr")).toHaveTextContent("rescue → nothing");
    await expect(screen.getByText(/everything on the disks is erased, and kindling cannot undo it/)).toBeVisible();
    await waitFor(() => expect(screen.getByText(/Runs 2 of 4/)).toHaveTextContent("after classify-storage, before install-new-machines"));
    await userEvent.click(press("refresh"));
    await waitFor(() => expect(sent("/api/policy/preview").length).toBeGreaterThan(1));
  },
};

/** A rule that only tags, first and last in the list, and that changes nothing. */
export const ReviewNoChange = {
  args: { rule: rule({ profile: null, unless: null, tag: ["lab"] }) },
  parameters: {
    api: {
      "POST /api/policy/preview": () => ok(impact({ changes: 0, fires: 0, rows: [] })),
      "POST /api/policy/validate": () => ok({ ok: true, rules: 1, profiles: 4, focus: focus({ position: 0, of: 1, after: null, before: null }) }),
    },
  },
  play: async ({ userEvent }) => {
    await userEvent.click(step("Review"));
    await expect(await screen.findByText(/would boot something different/)).toHaveTextContent("fires for 0, and 0 would");
    await expect(screen.getByText(/^then/)).toHaveTextContent("then carry on");
  },
};

/** The effect does not depend on the name, so it is shown before there is one. */
export const ReviewWithNoName = {
  play: async ({ userEvent }) => {
    await userEvent.click(await screen.findByRole("button", { name: /^Catch-all/ }));
    await userEvent.click(step("Review"));
    await expect(await screen.findByText(/would boot something different next time/)).toBeVisible();
    await expect(screen.getByText("(no name yet)")).toBeVisible();
    await expect(sent("/api/policy/preview")[0].body.rule.name).toBe("this-rule");
    // The server is not asked whether it can be saved until it has one.
    await new Promise((done) => setTimeout(done, 400));
    await expect(sent("/api/policy/validate")).toHaveLength(0);
  },
};

export const ReviewFailed = {
  args: { rule: rule() },
  parameters: { api: { "POST /api/policy/preview": offline } },
  play: async ({ userEvent }) => {
    await userEvent.click(step("Review"));
    await expect(await screen.findByText("Could not load the effect of this rule.")).toBeVisible();
    await userEvent.click(press("Try again"));
    await waitFor(() => expect(sent("/api/policy/preview")).toHaveLength(2));
  },
};

export const ReviewLoading = {
  args: { rule: rule() },
  parameters: { api: { "POST /api/policy/preview": never } },
  play: async ({ userEvent }) => {
    await userEvent.click(step("Review"));
    await expect(await screen.findByRole("button", { name: "checking…" })).toBeDisabled();
  },
};

/** Back and forth while the first answer is on its way: only the newest one is shown. */
export const SlowReview = {
  args: { rule: rule() },
  parameters: {
    api: {
      "POST /api/policy/preview": async () => {
        const turn = sent("/api/policy/preview").length;
        await new Promise((done) => setTimeout(done, turn < 3 ? 500 : 0));
        if (turn === 1) return fail(500, "The first one failed.");
        return ok(impact({ changes: turn === 2 ? 40 : 2 }));
      },
    },
  },
  play: async ({ userEvent }) => {
    await userEvent.click(step("Review"));
    for (let i = 0; i < 2; i += 1) {
      await userEvent.click(step("Name & order"));
      await userEvent.click(step("Review"));
    }
    await expect(await screen.findByText("2 machines would boot something different next time.")).toBeVisible();
    await new Promise((done) => setTimeout(done, 600));
    await expect(screen.queryByText("The first one failed.")).not.toBeInTheDocument();
  },
};

/** The server's reasons, on every step, and no Save. */
export const Problems = {
  args: { rule: rule() },
  parameters: {
    api: {
      "POST /api/policy/validate": () => ok({ ok: false, problems: ["`ubuntu` is not a profile"] }),
      "POST /api/policy/preview": () => ok({ ok: false, problems: ["`ubuntu` is not a profile"] }),
    },
  },
  play: async ({ userEvent }) => {
    await expect(await screen.findByText("`ubuntu` is not a profile")).toBeVisible();
    await expect(press("Save")).toBeDisabled();
    await userEvent.click(step("Review"));
    await expect(await screen.findByText("Fix the problems below to see the effect.")).toBeVisible();
  },
};

export const CheckFailed = {
  args: { rule: rule() },
  parameters: { api: { "POST /api/policy/validate": offline } },
  play: async () => {
    await expect(await screen.findByText(/This server is not answering/)).toBeVisible();
  },
};

/** One name, one value: the second would have replaced the first without a word. */
export const SameVariableTwice = {
  args: { rule: rule({ set: { role: "web" } }) },
  play: async ({ userEvent }) => {
    await userEvent.click(step("What happens"));
    await userEvent.click(press("+ variable"));
    await userEvent.type(screen.getByLabelText("Variable 2: name"), "role");
    await expect(await screen.findByText("The variable role is set twice. Keep one of them.")).toBeVisible();
    await expect(press("Save")).toBeDisabled();
  },
};

/** Only the newest answer counts. */
export const SlowCheck = {
  args: { rule: rule() },
  parameters: {
    api: {
      "POST /api/policy/validate": async ({ body }) => {
        if (body.rule.priority !== 100) return ok({ ok: true, focus: focus() });
        await new Promise((done) => setTimeout(done, 900));
        return ok({ ok: false, problems: ["About the old draft."] });
      },
    },
  },
  play: async ({ userEvent }) => {
    await waitFor(() => expect(sent("/api/policy/validate")).toHaveLength(1));
    await userEvent.click(step("Name & order"));
    await userEvent.type(screen.getByLabelText("Priority"), "0");
    await new Promise((done) => setTimeout(done, 1200));
    await expect(screen.queryByText("About the old draft.")).not.toBeInTheDocument();
  },
};

/** Starters somebody saved, for everybody who uses this server. */
export const SavedStarters = {
  parameters: {
    api: { "GET /api/policy/templates": () => ok({ data: [template(), template({ id: 9, name: "Racks", description: null }), template({ id: 10, name: "Blank", description: null, rule: {} })] }) },
  },
  play: async ({ userEvent }) => {
    await userEvent.click(await screen.findByRole("button", { name: "Delete the starter Racks" }));
    await expect(await screen.findByRole("alertdialog", { name: "Delete the starter Racks?" })).toBeVisible();
    await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancel" }));
    await userEvent.click(press("Delete the starter Racks"));
    await userEvent.click(press("Delete starter"));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Delete the starter Racks" })).not.toBeInTheDocument());
    await expect(press("Delete the starter Night installs")).toBeVisible();
    await userEvent.click(press(/^Night installs/));
    await expect(screen.getByLabelText("Time of day, from")).toHaveValue("22:00");
  },
};

export const DeletingAStarterFailed = {
  parameters: {
    api: { "GET /api/policy/templates": () => ok({ data: [template()] }), "DELETE /api/policy/templates/:id": () => fail(404, "there is no template 7") },
  },
  play: async ({ userEvent }) => {
    await userEvent.click(await screen.findByRole("button", { name: "Delete the starter Night installs" }));
    await userEvent.click(press("Delete starter"));
    await expect(await screen.findByText("there is no template 7")).toBeVisible();
    await expect(press("Delete starter")).toBeEnabled();
  },
};

/** The built-in ones are still there when the saved ones cannot be read. */
export const StartersFailed = {
  parameters: { api: { "GET /api/policy/templates": offline } },
  play: async () => {
    await expect(await screen.findByRole("button", { name: /^Blank rule/ })).toBeVisible();
  },
};

/** This rule as a starting point for the next one. */
export const SaveAsStarter = {
  args: { rule: rule({ description: null }) },
  parameters: { api: { "GET /api/policy/templates": () => ok({ data: [template()] }) } },
  play: async ({ userEvent }) => {
    await userEvent.click(press("Save as starter…"));
    const name = await screen.findByLabelText("Name of the starter");
    await expect(name).toHaveFocus();
    await userEvent.clear(name);
    await expect(press("Save starter")).toBeDisabled();
    await userEvent.keyboard("{Enter}");
    await userEvent.type(name, "Night installs");
    await expect(name).toHaveAccessibleDescription("There is a starter with this name. Saving replaces it.");
    await userEvent.keyboard("{Enter}");
    await expect(await screen.findByText("Saved the starter “Night installs”.")).toBeInTheDocument();
    const body = requests.find((r) => r.method === "POST" && r.path === "/api/policy/templates").body;
    await expect(body.name).toBe("Night installs");
    await expect(body.rule).not.toHaveProperty("name");

    await userEvent.click(press("Save as starter…"));
    await userEvent.click(within(await screen.findByRole("dialog", { name: "Save as a starter" })).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Save as a starter" })).not.toBeInTheDocument());
    await userEvent.click(press("Save as starter…"));
    await userEvent.click(within(await screen.findByRole("dialog", { name: "Save as a starter" })).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Save as a starter" })).not.toBeInTheDocument());
  },
};

export const SavingAStarterFailed = {
  args: { rule: rule() },
  parameters: { api: { "POST /api/policy/templates": () => fail(400, "a template needs a name") } },
  play: async ({ userEvent }) => {
    await userEvent.click(press("Save as starter…"));
    await userEvent.click(await screen.findByRole("button", { name: "Save starter" }));
    await expect(await screen.findByText("a template needs a name")).toBeInTheDocument();
    await expect(screen.getByLabelText("Name of the starter")).toHaveValue("install-new-machines");
  },
};

/** A profile that is not there yet is made without leaving the rule. */
export const NewProfile = {
  args: { rule: rule() },
  play: async ({ userEvent, args }) => {
    await userEvent.click(step("What happens"));
    await userEvent.click(press("New profile…"));
    await expect(args.onNewProfile).toHaveBeenCalledOnce();
  },
};

export const Saving = { args: { rule: rule(), saving: true }, play: async () => expect(press("Saving…")).toBeDisabled() };

/** Somebody else saved first. */
export const Stale = {
  args: { rule: rule(), stale: true },
  play: async ({ userEvent, args }) => {
    await userEvent.click(press("Load their change and keep mine"));
    await expect(args.onReload).toHaveBeenCalledOnce();
  },
};

/** No rules and no description to show, and a rule that is off. */
export const FirstRule = {
  args: { policy: policy({ rules: [rule({ name: "only", enabled: false })], profiles: profiles().slice(0, 1) }) },
  parameters: { api: { "POST /api/policy/validate": () => ok({ ok: true, focus: focus({ position: 1, of: 2 }) }) } },
  play: async ({ userEvent }) => {
    await userEvent.click(await screen.findByRole("button", { name: /^Blank rule/ }));
    await userEvent.click(step("Name & order"));
    await userEvent.type(screen.getByLabelText("Name"), "second");
    await expect(await screen.findByText(/second ← here/)).toBeVisible();
    await expect(press(/only \(off\)/)).toBeVisible();
  },
};

export const Phone = {
  args: { rule: rule({ name: "a-rule-with-a-very-long-name-indeed-for-one-machine" }) },
  globals: { viewport: { value: "phone320" } },
  play: async ({ userEvent }) => {
    await userEvent.click(step("Review"));
    await screen.findByRole("region", { name: "Machines this rule affects" });
  },
};
