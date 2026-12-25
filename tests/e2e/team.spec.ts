import { randomUUID } from "node:crypto";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { watchMail } from "./mail";

async function toggleLifecycle(container: Locator, action: "Show" | "Hide") {
  const button = container.getByRole("button", { name: `${action} lifecycle`, exact: true });
  const animated = await button.evaluate(async (el) => {
    (el as HTMLButtonElement).click();
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    const panel = el.parentElement?.nextElementSibling;
    const transition = panel
      ?.getAnimations()
      .find((t) => t instanceof CSSTransition && t.transitionProperty === "grid-template-rows");
    if (!transition) return false;
    await transition.finished;
    return true;
  });
  expect(animated).toBe(true);
  if (action === "Hide") await expect(container.locator(".lifecycleReveal")).toHaveCount(0);
}

async function login(page: Page, name: string) {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.locator("#username").fill(name);
  await page.locator("#password").fill("local-demo-only");
  await page.locator("#kc-login").click();
  await page.waitForURL("http://127.0.0.1:5174/");
}
test("organisation access and shared workflow across two sessions", async ({
  browser,
  page,
  request,
}, testInfo) => {
  test.setTimeout(60000);
  page.setDefaultTimeout(10000);
  const org = "Launch Productions";
  const invitations = await watchMail(request, `Join ${org}`);
  await login(page, "alex");
  await page.getByLabel("Organisation", { exact: true }).selectOption("/new");
  await page.getByLabel("Organisation name").fill(org);
  await page.getByRole("button", { name: "Create organisation" }).click();
  await page.waitForURL("**/team");
  const id = new URL(page.url()).pathname.split("/")[1];
  const headers = { "x-organisation": id, origin: "http://127.0.0.1:5174" };
  const sam = await browser.newPage();
  sam.setDefaultTimeout(10000);
  try {
    for (const name of ["Production", "Lighting"]) {
      await page.getByText("Add role", { exact: true }).click();
      await page.getByLabel("Role name").fill(name);
      if (name === "Production") await page.getByLabel("Description").fill("Organise the crew.");
      if (name === "Lighting")
        await page.getByLabel("Reports to").selectOption({ label: "Production" });
      await page.getByText("Save", { exact: true }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.getByText(name, { exact: true })).toBeVisible();
    }
    const branch = page.getByRole("button", { name: "Production", exact: true });
    const toggle = page.getByRole("button", { name: "Description for Production" });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByText("Organise the crew.")).toBeHidden();
    await page.getByLabel("Edit Production").click();
    const description = page.getByRole("dialog").getByLabel("Description");
    await expect(description).toHaveValue("Organise the crew.");
    await description.fill("Coordinate the crew and lighting.");
    await page.getByText("Save", { exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.reload();
    const text = page.getByText("Coordinate the crew and lighting.");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(text).toBeHidden();
    async function checkToggle(control: Locator, content: Locator, open: boolean) {
      const transition = await control.evaluate(async (button) => {
        (button as HTMLButtonElement).click();
        await new Promise(requestAnimationFrame);
        const panel = document.getElementById(button.getAttribute("aria-controls") ?? "");
        return panel
          ?.getAnimations()
          .some((a) => a instanceof CSSTransition && a.transitionProperty === "grid-template-rows");
      });
      expect(transition).toBe(true);
      await expect(control).toHaveAttribute("aria-expanded", String(open));
      await expect(content).toBeVisible({ visible: open });
    }
    for (const open of [true, false]) {
      await checkToggle(toggle, text, open);
      await expect(page.getByLabel("Edit Lighting")).toBeVisible();
    }
    for (const open of [false, true]) {
      await checkToggle(branch, page.getByLabel("Edit Lighting"), open);
    }
    await page.getByLabel("Edit Production").click();
    await page.getByLabel("Reports to").selectOption({ label: "Lighting" });
    await page.getByText("Save", { exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("descendants");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Discard changes" }).click();
    await page.getByText("Invite member", { exact: true }).click();
    await page.getByLabel("Email address").fill("sam@example.test");
    await page.getByLabel("Lighting", { exact: true }).check();
    await page.getByText("Send invitation").click();
    let mailId = "";
    await expect
      .poll(
        async () => {
          mailId = (await invitations())[0]?.ID;
          return Boolean(mailId);
        },
        { timeout: 12000 },
      )
      .toBe(true);
    const mail = await (
      await request.get(`http://127.0.0.1:58025/api/v1/message/${mailId}`)
    ).json();
    expect(mail.HTML).toContain(`>Join ${org}</a>`);
    const link = mail.Text.trim().split("\n").pop();
    const accept = () =>
      page.request.post("/api/v1/invitations/accept", {
        headers,
        data: { token: link.split("=")[1] },
      });
    expect((await accept()).status()).toBe(403);
    await login(sam, "sam");
    expect((await sam.request.get("/api/v1/team", { headers })).status()).toBe(403);
    await sam.goto(link);

    await sam.getByText("Accept invitation", { exact: true }).click();
    await expect(sam.getByRole("heading", { name: "Team", exact: true })).toBeVisible();
    await expect(sam.locator("li small").filter({ hasText: "Sam Lee" })).toBeVisible();
    await sam.screenshot({ path: testInfo.outputPath("team.png") });
    expect(
      (
        await sam.request.post("/api/v1/invitations/accept", {
          headers,
          data: { token: link.split("=")[1] },
        })
      ).status(),
    ).toBe(403);
    expect(
      (
        await sam.request.get("/api/v1/demo/events", { headers: { "x-organisation": "aya" } })
      ).status(),
    ).toBe(403);
    expect(
      (
        await sam.request.post("/api/v1/team/roles", {
          headers,
          data: { name: "Other", id: null, parent: null },
        })
      ).status(),
    ).toBe(403);
    await page.reload();
    await page.getByLabel("Manage Alex Morgan").click();
    await page.getByLabel("Lighting", { exact: true }).check();
    await page.getByText("Save", { exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByText("Blueprints", { exact: true }).click();
    await page.getByText("New blueprint", { exact: true }).click();
    await page.getByLabel("Blueprint name").fill("Creative launch");
    const editor = page.getByRole("dialog", { name: "Blueprint editor" });
    await expect(editor.locator(".step-milestone .step-task")).toHaveCount(2);
    await page.screenshot({ path: testInfo.outputPath("workflow-list.png") });
    await editor.getByText("+ Add field").click();
    const ticket = editor.locator(".fieldRow[open]");
    await ticket.getByLabel("Field label").fill("Ticket link");
    await ticket.locator("select").first().selectOption("url");
    for (const summary of await editor.locator(".step-task > .stepSummary").all()) {
      await summary.click();
      if ((await summary.textContent())?.includes("Produce artwork")) {
        await editor.locator(".completionFields summary").click();
        await editor.getByRole("checkbox", { name: /Ticket link/ }).check();
        await editor.getByRole("button", { name: "Add subtask" }).click();
        await editor.getByLabel("Subtask 1", { exact: true }).fill("Check logo");
      }
      await editor.getByRole("button", { name: "Assignees" }).click();
      await editor.getByRole("checkbox", { name: "Lighting" }).check();
      await editor.getByRole("button", { name: "Done", exact: true }).click();
      await summary.click();
    }
    await editor.locator(".stepSummary").filter({ hasText: "Approve artwork" }).click();
    await editor.getByRole("button", { name: "Prerequisites", exact: true }).click();
    const option = editor.getByRole("checkbox", { name: /Produce artwork/ });
    await expect(option).toBeChecked();
    await option.uncheck();
    await editor.getByLabel("Find prerequisite").fill("produce");
    await option.check();
    await page.keyboard.press("Escape");
    await expect(editor).toBeVisible();
    await editor.locator(".stepSummary").filter({ hasText: "Approve artwork" }).click();
    await toggleLifecycle(editor, "Show");
    await expect(page.locator(".flowNode")).toHaveCount(4);
    await expect
      .poll(() =>
        editor.locator(".graphCanvas").evaluate((canvas) => {
          const rect = canvas.getBoundingClientRect();
          const cards = Array.from(canvas.querySelectorAll(".flowNode"), (n) =>
            n.getBoundingClientRect(),
          );
          const left = Math.min(...cards.map((c) => c.left));
          const right = Math.max(...cards.map((c) => c.right));
          return Math.abs((left + right - rect.left - rect.right) / 2);
        }),
      )
      .toBeLessThan(2);
    await page.getByRole("button", { name: "Full workflow" }).click();
    await expect(page.locator(".flowNode")).toHaveCount(6);
    await expect(editor.locator(".graphUI")).not.toContainText("Check logo");
    await editor.getByRole("button", { name: "Expand lifecycle" }).click();
    await expect(editor.locator(".graphUI:popover-open")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(editor.locator(".graphUI:popover-open")).toHaveCount(0);
    await expect(editor).toBeVisible();
    await expect(editor.locator(".react-flow__edge-path[style*=dasharray]")).toHaveCount(0);
    await expect(editor.getByText("Required for", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Approve artwork", exact: true }).press("Enter");
    await page.getByRole("button", { name: "Remove Produce artwork" }).click();
    const handles = (task: string) =>
      page
        .locator(".react-flow__node-card")
        .filter({ has: page.getByRole("button", { name: task, exact: true }) });
    await expect(page.getByText(/Prerequisite removed/)).toBeVisible();
    await page.locator(".graphCanvas").scrollIntoViewIfNeeded();
    await handles("Produce artwork")
      .locator(".source")
      .dragTo(handles("Approve artwork").locator(".target"));

    await expect(page.getByText(/Prerequisite added/)).toBeVisible();
    await toggleLifecycle(editor, "Hide");
    await page.getByText("Save draft").click();
    await page.getByText("Publish", { exact: true }).click();
    await expect(page.getByText("published · v1")).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("blueprint.png") });
    await page.getByText("Events", { exact: true }).click();
    await page.getByText("New event", { exact: true }).click();
    await page.getByLabel("Event name").fill("Launch");
    await page.getByLabel("Event date").fill("2031-04-15");
    await page.getByRole("textbox", { name: "Venue" }).fill("Hall");
    await expect(page.getByText("2031-03-01")).toBeVisible();
    await page.getByText("Save draft").click();
    await sam.goto(`/${id}/work`);
    await expect(sam.getByText("You're all caught up.")).toBeVisible();
    await page.getByText("Publish event").click();
    await expect(page.getByRole("button", { name: "Approve artwork", exact: true })).toBeDisabled();
    await expect(sam.getByText("Produce artwork", { exact: true })).toBeVisible({ timeout: 8000 });
    await expect(sam.getByText("Waiting for Produce artwork →")).toBeVisible();
    const trigger = sam.getByRole("button", { name: "Produce artwork", exact: true });
    const popup = sam.getByRole("dialog", { name: "Produce artwork" });
    const logo = sam.getByRole("checkbox", { name: "Check logo" });
    await logo.click();
    await expect(logo).toBeChecked();
    await expect(sam.getByText("1 of 1 done")).toBeVisible();
    await sam.reload();
    await expect(logo).toBeChecked();
    await trigger.click();
    await expect(popup).toBeVisible();
    await expect(popup.getByRole("button", { name: "Reschedule task" })).toHaveCount(0);
    await expect(popup.getByLabel(/Ticket link/)).toBeVisible();
    await popup.getByLabel("New subtask").fill("Export print file");
    await popup.getByRole("button", { name: "Add subtask" }).click();
    await expect(popup.getByText("1 of 2 done")).toBeVisible();
    await expect(popup.getByLabel("New subtask")).toHaveValue("");
    const sourceRow = sam.locator(".personalRow").filter({ has: trigger });
    await expect(sourceRow).toHaveCSS("opacity", "0");
    await expect(popup).toHaveCSS("opacity", "1");
    await expect(sam).toHaveURL(`/${id}/work`);
    await popup.getByRole("button", { name: "Close", exact: true }).click();
    await expect(trigger).toBeFocused();
    await expect(sourceRow).toHaveCSS("opacity", "1");
    await trigger.press("Enter");
    await expect(popup).toBeVisible();
    await sam.mouse.click(8, 8);
    await expect(trigger).toBeFocused();
    await trigger.click();
    await sam.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    const frozen =
      testInfo.project.name === "chromium"
        ? await sam.addStyleTag({
            content: `
      ::view-transition-group(arc-popup){animation-play-state:paused;animation-delay:-72ms}
      ::view-transition-old(arc-popup){animation-play-state:paused;animation-delay:-17ms}`,
          })
        : null;
    await trigger.click();
    await expect(sourceRow).toHaveCSS("opacity", "0");
    if (frozen) {
      await sam.screenshot({ path: testInfo.outputPath("morph.png") });
      await frozen.evaluate((tag) => {
        tag.parentNode?.removeChild(tag);
      });
    }
    await expect(popup).not.toHaveAttribute("data-morph", "surface");
    await sam.screenshot({ path: testInfo.outputPath("popup.png") });
    await popup.getByRole("link", { name: "Show in project" }).click();
    await expect(sam).toHaveURL(/events\/[^?]+\?task=/);
    await expect(
      sam.getByRole("dialog").getByRole("heading", { name: "Produce artwork" }),
    ).toBeVisible();
    const drawer = sam.getByRole("dialog");
    await expect(drawer.getByRole("checkbox", { name: "Check logo" })).toBeChecked();
    await drawer.getByRole("button", { name: "Edit Export print file" }).click();
    await drawer.getByLabel("Edit subtask").fill("Export PDF");
    await drawer.getByRole("button", { name: "Save", exact: true }).click();
    await expect(drawer.getByRole("checkbox", { name: "Export PDF" })).toBeEnabled();
    await drawer.getByRole("button", { name: "Remove Export PDF" }).click();
    await expect(drawer.getByText("1 of 1 done")).toBeVisible();
    await sam.getByText("Complete task", { exact: true }).click();
    await expect(drawer.getByLabel(/Ticket link/)).toBeFocused();
    await drawer.getByLabel(/Ticket link/).fill("https://example.test/tickets");
    await sam.getByText("Complete task", { exact: true }).click();
    await expect(page.getByText("1 of 2 required tasks complete")).toBeVisible({ timeout: 8000 });
    await page.getByRole("button", { name: "Approve artwork", exact: true }).click();
    await expect(sam.getByText("2 of 2 required tasks complete")).toBeAttached({ timeout: 8000 });
    await sam.getByRole("button", { name: "Details", exact: true }).click();
    await expect(sam.getByText("https://example.test/tickets")).toBeVisible();
    await sam.getByRole("button", { name: "Overview", exact: true }).click();
    await sam.getByRole("button", { name: "Add task" }).click();
    await sam.getByLabel("Task title").fill("Check lighting rig");
    await sam.getByRole("dialog").getByRole("button", { name: "Add subtask", exact: true }).click();
    await sam.getByLabel("Subtask 1", { exact: true }).fill("Test dimmer");
    const requires = sam
      .getByRole("dialog")
      .locator("details")
      .filter({ hasText: "Prerequisites" });
    await requires.locator("summary").click();
    const milestone = requires.getByRole("checkbox", { name: /Announcement ready/ });
    await milestone.check();
    await expect(requires.locator(".prereqChildren input:disabled:checked")).toHaveCount(2);
    await milestone.uncheck();
    await requires.locator("summary").click();
    await sam.getByRole("button", { name: "Assignees" }).click();
    await sam.getByRole("checkbox", { name: "Sam Lee" }).check();
    await sam.getByRole("checkbox", { name: "Lighting" }).check();
    await sam.getByRole("button", { name: "Done", exact: true }).click();
    await sam.getByRole("button", { name: "Create task" }).click();
    await expect(sam.getByRole("dialog")).toHaveCount(0);
    await sam.getByRole("link", { name: /My work/ }).click();
    await expect(sam).toHaveURL(`/${id}/work`);
    await expect(sam.getByRole("checkbox", { name: "Test dimmer" })).toBeVisible();
    await sam
      .locator(".taskRow .openWork")
      .filter({ hasText: "Check lighting rig" })
      .press("Enter");
    await expect(sam.getByRole("dialog", { name: "Check lighting rig" })).toBeVisible();
    await sam.getByText("Hand over task", { exact: true }).press("Enter");
    await sam.getByLabel("New assignee").selectOption({ label: "Alex Morgan" });
    await sam.getByText("Confirm handover").press("Enter");
    await expect(sam.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("link", { name: /My work/ }).click();
    // The role already grants access before the handover arrives. Opening early
    // would intentionally pin the previous revision in the task editor.
    const rig = page.locator(".taskRow").filter({ hasText: "Check lighting rig" });
    await expect(rig).toHaveCount(1, { timeout: 8000 });
    await expect(rig).toContainText("Lighting, Alex Morgan", { timeout: 8000 });
    await rig.locator(".openWork").click();
    await expect(page.getByRole("dialog").getByText(/assignment changed/)).toBeVisible({
      timeout: 8000,
    });
    await page.getByText("Start task", { exact: true }).click();
    const taskDialog = page.getByRole("dialog");
    await expect(taskDialog.getByText("Started by Alex Morgan", { exact: true })).toBeVisible();
    await taskDialog.getByRole("button", { name: "Release task" }).click();
    await expect(taskDialog.getByText("Started by Alex Morgan", { exact: true })).toHaveCount(0);
    await taskDialog.getByRole("button", { name: "Start task" }).click();
    await expect(taskDialog.getByRole("button", { name: "Release task" })).toBeVisible();
    await page.getByLabel("Comment").fill("Rig diagram attached");
    await page.getByLabel("Evidence link").fill("https://example.org/rig");
    await page.getByLabel("Ping a member").selectOption({ label: "Sam Lee" });
    await page.getByText("Post update").click();
    await expect(page.getByText("View evidence ↗")).toBeVisible();
    await sam.getByRole("link", { name: /My work/ }).click();
    await expect(sam.getByText("Rig diagram attached")).toBeVisible({ timeout: 8000 });
    await expect(sam.getByText(/Started by Alex Morgan/)).toBeVisible();
    await sam.screenshot({ path: testInfo.outputPath("personal.png") });
    await sam.getByText("Mark read").click();
    await expect(sam.getByText("Mark read")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.goto(`/${id}/team`);

    await page.getByLabel("Manage Sam Lee").click();
    await page.getByLabel("Access").selectOption("admin");
    await page.getByLabel("Production", { exact: true }).check();
    await page.getByText("Save", { exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const promoted = await (await sam.request.get("/api/v1/team", { headers })).json();
    const member = promoted.members.find((m: { email: string }) => m.email === "sam@example.test");
    expect(member.roles).toHaveLength(2);
    expect(member.permission).toBe("admin");
    expect((await sam.request.delete("/api/v1/team", { headers })).status()).toBe(403);
    await page.getByLabel("Manage Sam Lee").click();
    await page.getByLabel("Access").selectOption("remove");
    await page.getByText("Save", { exact: true }).click();
    await expect(page.getByLabel("Manage Sam Lee")).toHaveCount(0);
    expect((await sam.request.get("/api/v1/team", { headers })).status()).toBe(403);
  } finally {
    await sam.close();
    expect((await page.request.delete("/api/v1/team", { headers })).ok()).toBeTruthy();
  }
});

test("connected blueprint cards preserve checkpoints and multiple prerequisites", async ({
  page,
}, info) => {
  await login(page, "alex");
  const origin = "http://127.0.0.1:5174";
  const org = await (
    await page.request.post("/api/v1/organisations", {
      headers: { origin },
      data: { name: `Editor ${randomUUID()}` },
    })
  ).json();
  const headers = { origin, "x-organisation": org.id };
  try {
    await page.goto(`/${org.id}/blueprints`);
    await page.getByText("New blueprint", { exact: true }).click();
    const editor = page.getByRole("dialog", { name: "Blueprint editor" });
    const click = (name: string) => editor.getByRole("button", { name, exact: true }).click();
    const expanding = await editor
      .locator(".stepSummary")
      .first()
      .evaluate(async (button) => {
        (button as HTMLButtonElement).click();
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        return button.nextElementSibling
          ?.getAnimations()
          .some((t) => t instanceof CSSTransition && t.transitionProperty === "grid-template-rows");
      });
    expect(expanding).toBe(true);
    await page.mouse.click(5, 5);
    await expect(editor).toHaveCount(0);
    await page.getByText("New blueprint", { exact: true }).click();
    await editor.getByLabel("Blueprint name").fill("Show launch");
    await page.mouse.click(5, 5);
    await page.getByRole("button", { name: "Keep editing" }).click();
    await expect(editor.getByLabel("Blueprint name")).toHaveValue("Show launch");
    await editor.getByText("+ Add field").click();
    await editor.locator(".fieldRow[open]").getByLabel("Field label").fill("Ticket link");
    await click("Add milestone");
    await expect(editor.locator(".fieldRow[open]")).toHaveCount(0);
    await editor
      .getByRole("textbox", { name: "Name", exact: true, disabled: false })
      .fill("Doors open");
    await editor.locator(".stepSummary").filter({ hasText: "Doors open" }).click();
    await editor.getByText("Add checkpoint", { exact: true }).first().click();
    await editor
      .getByRole("textbox", { name: "Name", exact: true, disabled: false })
      .fill("Final review");
    await editor
      .locator(".step-checkpoint")
      .getByRole("button", { name: "Prerequisites", exact: true, disabled: false })
      .click();
    await expect(editor.getByRole("checkbox", { name: /Announcement ready/ })).toHaveCount(0);
    const prerequisite = editor.getByRole("checkbox", { name: /Produce artwork/ });
    const dependent = editor.getByRole("checkbox", { name: /Approve artwork/ });
    await dependent.check();
    await expect(prerequisite).toBeChecked();
    await expect(prerequisite).toBeDisabled();
    await dependent.uncheck();
    await expect(prerequisite).not.toBeChecked();
    await prerequisite.check();
    await dependent.check();
    await click("Done");
    const checkpoint = editor.locator(".step-checkpoint > .stepSummary");
    await expect(checkpoint).toHaveAttribute("aria-expanded", "true");
    await editor.locator(".step-checkpoint").getByText("Add task").click();
    await expect(checkpoint).toHaveAttribute("aria-expanded", "false");
    await expect(editor.locator(".stepSummary[aria-expanded=true]")).toHaveCount(1);
    const newTaskName = editor.locator(".step-checkpoint .step-task .stepSettings input").first();
    await expect(newTaskName).toBeFocused();
    await expect(editor.locator(".step-checkpoint > .stepDetails")).toHaveCount(0);
    await expect(newTaskName).toBeInViewport();
    await editor
      .getByRole("textbox", { name: "Name", exact: true, disabled: false })
      .fill("Review assets");
    await editor
      .locator(".step-checkpoint")
      .getByRole("button", { name: "Prerequisites", exact: true, disabled: false })
      .click();
    await expect(editor.locator(".prereqOptions input")).toHaveCount(0);
    await click("Done");
    await editor.locator(".stepSummary").filter({ hasText: "Review assets" }).click();
    await editor.locator(".step-milestone").last().getByText("Add task", { exact: true }).click();
    await editor
      .getByRole("textbox", { name: "Name", exact: true, disabled: false })
      .fill("Open entrance");
    await editor
      .getByRole("button", { name: "Prerequisites", exact: true, disabled: false })
      .click();
    await expect(
      editor.getByRole("checkbox", { name: /Final review|Review assets|Produce artwork/ }),
    ).toHaveCount(0);
    const group = editor.getByRole("checkbox", { name: /Announcement ready/ });
    await group.check();
    await expect(editor.locator(".prereqChildren input:checked:disabled")).toHaveCount(4);
    await expect(editor.locator(".prereqChildren .prereqChildren")).toContainText("Review assets");
    await group.uncheck();
    await expect(editor.locator(".prereqChildren input:checked")).toHaveCount(0);
    await click("Done");
    await click("Save draft");
    await expect(editor).toHaveCount(0);
    await page.reload();
    const overview = page.locator(".planGrid article").filter({ hasText: "Show launch" });
    await expect(overview.locator("h2,h3")).toHaveText(["Show launch", "Fields", "Workflow"]);
    await expect(
      overview.getByRole("table", { name: "Fields" }).getByText("Ticket link"),
    ).toBeVisible();
    await expect(overview.locator(".workflowStage strong")).toHaveText([
      "Start",
      "Event Complete",
      "End",
    ]);
    await expect(
      overview.locator(".step-milestone .step-checkpoint .stepSummary strong").first(),
    ).toHaveText("Final review");
    await expect(overview.locator(".workflowSteps > .stepCard > .stepSummary strong")).toHaveText([
      "Announcement ready",
      "Doors open",
    ]);
    await page.screenshot({ path: info.outputPath("overview.png"), fullPage: true });
    await overview.locator(".step-checkpoint > .stepSummary").press("Enter");
    await overview
      .locator(".stepFacts")
      .getByRole("button", { name: "Produce artwork", exact: true })
      .click();
    await expect(overview.locator(".stepFacts")).toHaveCount(1);
    await expect(overview.locator(".stepFacts")).toBeFocused();
    await expect(overview.locator(".step-checkpoint > .stepSummary")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await expect(overview.locator("input,select")).toHaveCount(0);
    await overview.getByRole("button", { name: "Automation" }).click();
    const automation = page.getByRole("dialog", { name: "Blueprint automation" });
    await expect(automation).toBeVisible();
    await expect(overview).not.toHaveAttribute("data-morph", "hidden");
    const closeTransform = await automation.evaluate((dialog) => {
      dialog.querySelector<HTMLButtonElement>(".close")?.click();
      const animation = dialog
        .getAnimations()
        .find((a) => a.effect instanceof KeyframeEffect && a.effect.target === dialog);
      return (animation?.effect as KeyframeEffect)?.getKeyframes().at(-1)?.transform;
    });
    expect(closeTransform).toContain("scale(0.98");
    await expect(automation).toHaveCount(0);
    await toggleLifecycle(overview, "Show");
    const flow = overview.locator(".react-flow");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(flow).toHaveCSS("color-scheme", "dark");
    await expect(flow.locator(".flowNode").first()).toBeVisible();
    await expect(flow.locator(".react-flow__controls button").first()).toHaveCSS(
      "background-color",
      "rgb(27, 31, 45)",
    );
    await page.emulateMedia({ colorScheme: "light" });
    await expect(flow).toHaveCSS("color-scheme", "light");
    await expect(overview.locator(".flowNode").first()).toBeVisible();
    await overview.getByText("Full workflow", { exact: true }).click();
    await expect(overview.locator(".flowGroup.checkpoint")).toHaveCount(1);
    await expect
      .poll(() =>
        overview.evaluate((el) => {
          const bounds = (selector: string) => el.querySelector(selector)?.getBoundingClientRect();
          const boxes = [
            bounds(".flowGroup.milestone"),
            bounds(".flowGroup.checkpoint"),
            bounds('[aria-label="Review assets"].flowNode'),
          ];
          return boxes.slice(1).every((child, i) => {
            const parent = boxes[i];
            return (
              child &&
              parent &&
              child.left > parent.left &&
              child.right < parent.right &&
              child.top > parent.top &&
              child.bottom < parent.bottom
            );
          });
        }),
      )
      .toBe(true);
    await expect(overview.locator(".react-flow__handle:visible")).toHaveCount(0);
    await expect(overview.locator(".react-flow__edge-path").first()).toBeAttached();
    await overview.locator(".graphCanvas").screenshot({ path: info.outputPath("nested.png") });
    await page.setViewportSize({ width: 390, height: 850 });
    await expect(overview.locator(".react-flow__handle:visible")).toHaveCount(0);
    await expect(overview.locator(".react-flow__edge-path").first()).toBeAttached();
    await overview
      .locator(".graphCanvas")
      .screenshot({ path: info.outputPath("nested-mobile.png") });
    await toggleLifecycle(overview, "Hide");
    await page.setViewportSize({ width: 390, height: 850 });
    await page.screenshot({ path: info.outputPath("overview-mobile.png"), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await page.getByText("Edit draft", { exact: true }).click();
    await expect(overview).toHaveCSS("opacity", "0");
    await expect(editor).toHaveCSS("opacity", "1");
    await editor.locator("summary").filter({ hasText: "Ticket link" }).click();
    await expect(editor.locator(".fieldRow[open]").getByLabel("Field label")).toHaveValue(
      "Ticket link",
    );
    await expect(editor.locator(".workflowSteps > .stepCard > .stepSummary strong")).toHaveText([
      "Announcement ready",
      "Doors open",
    ]);
    await expect(editor.locator(".workflowStage strong")).toHaveText([
      "Start",
      "Event Complete",
      "End",
    ]);
    const review = editor.locator(".step-milestone .step-checkpoint");
    await expect(review).toContainText("2 prerequisites");
    await page.setViewportSize({ width: 390, height: 850 });
    await review.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath("checkpoint.png") });
    await review.locator(":scope > .stepSummary").press("Enter");
    await editor
      .locator(".step-checkpoint")
      .getByRole("button", { name: "Prerequisites", exact: true, disabled: false })
      .click();
    await expect(editor.locator(".prereqOptions input:checked")).toHaveCount(2);
    await editor.locator(".prereqMenu").scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath("dropdown.png") });
    expect(await editor.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await click("Done");
    await editor.getByText("+ Add field").click();
    await page.mouse.click(4, 4);
    await page.getByRole("button", { name: "Discard changes" }).click();
    await expect(editor).toHaveCount(0);
  } finally {
    expect((await page.request.delete("/api/v1/team", { headers })).ok()).toBeTruthy();
  }
});

test("field defaults, task settings, signed offsets and drag order survive publication", async ({
  page,
}) => {
  await login(page, "alex");
  const origin = "http://127.0.0.1:5174";
  const org = (
    await (
      await page.request.post("/api/v1/organisations", {
        headers: { origin },
        data: { name: `Editor ${randomUUID()}` },
      })
    ).json()
  ).id;
  const headers = { origin, "x-organisation": org };
  try {
    await page.request.post("/api/v1/team/roles", {
      headers,
      data: { name: "Designer", id: null, parent: null },
    });
    const team = await (await page.request.get("/api/v1/team", { headers })).json();
    await page.request.post("/api/v1/team/members", {
      headers,
      data: { actor: team.members[0].id, permission: "owner", roles: [team.roles[0].id] },
    });
    await page.goto(`/${org}/blueprints`);
    await page.getByText("New blueprint", { exact: true }).click();
    const editor = page.getByRole("dialog", { name: "Blueprint editor" });
    await editor.getByLabel("Blueprint name").fill("Launch");
    await expect(editor.locator(".fixedField")).toHaveCount(6);
    await expect(editor.locator(".fixedField input, .fixedField button")).toHaveCount(0);
    for (const [key, value] of Object.entries({
      name: "Sound",
      day: "2032-01-15",
      time: "18:45",
      zone: "Europe/Paris",
      venue: "Main hall",
      description: "Doors at six",
    })) {
      const control = editor.locator(`#preset-${key}`);
      const row = editor.locator(`.fieldRow:has(#preset-${key})`);
      await row.locator("summary").click();
      await expect(row.getByText("Remove field")).toHaveCount(0);
      await control.fill(value);
      await row.locator("summary").click();
    }
    await editor.getByText("+ Add field").click();
    const location = editor.locator(".fieldRow[open]");
    await location.getByLabel("Field label").fill("Location");
    await location.getByLabel("Default value").fill("Studio");
    const summary = (name: string) => editor.locator(".stepSummary").filter({ hasText: name });
    await summary("Announcement ready").click();
    await expect(editor.getByRole("button", { name: "Assignees" })).toHaveCount(0);
    await summary("Announcement ready").click();
    await summary("Produce artwork").click();
    const task = editor.locator(".step-task").filter({ hasText: "Produce artwork" });
    await task.getByLabel("Description").fill("Use approved wordmark");
    const offset = task.getByLabel(/Offset/);
    await offset.clear();
    await expect(offset).toHaveValue("");
    await offset.pressSequentially("-14");
    await expect(offset).toHaveValue("-14");
    await task.getByRole("button", { name: "Assignees" }).click();
    await task.getByRole("checkbox", { name: "Designer" }).check();
    await expect(task.getByRole("button", { name: "Assignees" })).toHaveText("Designer");
    await expect(summary("Produce artwork")).toContainText("Alex Morgan");
    await task.getByRole("checkbox", { name: "Alex Morgan" }).check();
    await task.getByRole("button", { name: "Done", exact: true }).click();
    await expect(task.getByRole("button", { name: "Assignees" })).toHaveText(
      "Designer, Alex Morgan",
    );
    await summary("Produce artwork").click();
    await expect(task.locator(".stepDetails")).toHaveCount(0);
    const gripA = editor.getByRole("button", { name: "Move Produce artwork" });
    await gripA.evaluate((el) => el.scrollIntoView({ block: "center" }));
    const first = await gripA.boundingBox();
    const second = await summary("Approve artwork").boundingBox();
    if (!first || !second) throw Error("Missing task cards");
    const frames = await summary("Approve artwork").evaluateHandle((el) => {
      const positions: number[] = [];
      function sample() {
        positions.push(el.getBoundingClientRect().top);
        if (positions.length < 120 && el.isConnected) requestAnimationFrame(sample);
      }
      sample();
      return positions;
    });
    await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2);
    await page.mouse.down();
    const x = second.x + second.width / 2,
      y = second.y + second.height * 0.8;
    await page.mouse.move(x, y, { steps: 12 });
    await page.mouse.move(x, y + 1);
    // The neighbour must take the original spot before releasing the mouse.
    await expect
      .poll(async () => (await summary("Approve artwork").boundingBox())?.y ?? Infinity)
      .toBeLessThan(first.y);
    await expect(editor.locator("[data-lifted]")).toContainText("Produce artwork");
    expect(
      await frames.evaluate((ys, { start, end }) => ys.some((y) => y > start + 3 && y < end - 3), {
        start: first.y,
        end: second.y,
      }),
    ).toBe(true);
    await expect(editor.locator(".step-task .stepSummary strong")).toHaveText([
      "Produce artwork",
      "Approve artwork",
    ]);
    await page.mouse.up();
    await expect(editor.locator(".step-task .stepSummary strong")).toHaveText([
      "Approve artwork",
      "Produce artwork",
    ]);
    // Drag from the summary itself and release before the slide finishes.
    const quickMove = async (from: string, to: string) => {
      const a = await summary(from).boundingBox();
      const b = await summary(to).boundingBox();
      if (!a || !b) throw Error("Missing summary");
      await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
      await page.mouse.down();
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await page.mouse.up();
      await expect(editor.locator(".step-task .stepSummary strong")).toHaveText([from, to]);
      await expect(summary(from)).toHaveAttribute("aria-expanded", "false");
      await editor
        .locator(".nestedTasks")
        .evaluate((el) =>
          Promise.allSettled(
            el.getAnimations({ subtree: true }).map((animation) => animation.finished),
          ),
        );
    };
    await quickMove("Produce artwork", "Approve artwork");
    await quickMove("Approve artwork", "Produce artwork");
    await editor.getByText("Add event task").click();
    await summary("Approve artwork").click();
    const approve = editor
      .locator(".step-task")
      .filter({ has: page.locator(".stepInfo strong", { hasText: "Approve artwork" }) });
    await approve.getByRole("button", { name: "Prerequisites" }).click();
    await expect(approve.locator(".prereqOptions")).not.toContainText("Untitled");
    await expect(approve.getByRole("checkbox", { name: /Produce artwork/ })).toBeChecked();
    await approve.getByRole("button", { name: "Done", exact: true }).click();
    await editor.locator(".workflowSteps > .step-task > .stepSummary").click();
    await expect(summary("Approve artwork")).toHaveAttribute("aria-expanded", "false");
    await editor
      .locator(".workflowSteps > .step-task")
      .getByRole("textbox", { name: "Name", exact: true })
      .fill("Follow up");
    const follow = editor.locator(".workflowSteps > .step-task");
    const phase = follow.getByLabel("Event phase");
    await phase.selectOption({ label: "After event" });
    const divider = editor.locator(".workflowStage").filter({ hasText: "Event Complete" });
    const grip = follow.locator(".stepGrip");
    await expect(editor.locator(".workflowStage + .step-task")).toContainText("Follow up");
    await grip.dragTo(divider);
    await expect(phase).toHaveValue("delivery");
    await follow.locator(".stepSummary").click();
    await expect(follow.locator(".stepDetails")).toHaveCount(0);
    await grip.dragTo(divider);
    await expect(
      editor.locator(".workflowStage:has-text('Event Complete') + .step-task"),
    ).toContainText("Follow up");
    await follow.locator(".stepSummary").click();
    await expect(phase).toHaveValue("closure");
    await editor.getByText("Save draft").click();
    await page.getByText("Publish", { exact: true }).click();
    await expect(page.getByText("published · v1")).toBeVisible();
    await page.getByRole("link", { name: "Events", exact: true }).click();
    await page.getByText("New event", { exact: true }).click();
    await expect(page.getByLabel("Location")).toHaveValue("Studio");
    await expect(page.getByLabel("Event name")).toHaveValue("Sound");
    await expect(page.getByLabel("Event date")).toHaveValue("2032-01-15");
    await expect(page.getByLabel("Start time")).toHaveValue("18:45");
    await expect(page.getByLabel("Time zone")).toHaveValue("Europe/Paris");
    await expect(page.getByLabel("Venue")).toHaveValue("Main hall");
    await expect(page.getByLabel("Description")).toHaveValue("Doors at six");
    await page.getByText("Save draft").click();
    await expect(page.getByText("Publish event")).toBeVisible();
    const life = (await (await page.request.get("/api/v1/demo/events", { headers })).json())[0]
      .lifecycle;
    expect(life.nodes[0].owner).toBe("Alex Morgan");
    expect(life.nodes[3]).toMatchObject({ title: "Follow up", gate: "closure" });
    expect(life.nodes[1]).toMatchObject({
      title: "Approve artwork",
      needs: [2],
      owner: "Unassigned",
    });
    expect(life.nodes[2]).toMatchObject({
      description: "Use approved wordmark",
      offset: -14,
      owner: "Alex Morgan",
    });
    await page.getByRole("button", { name: "Timeline", exact: true }).click();
    const item = page.locator("button.track").filter({ hasText: "Approve artwork" });
    const dialog = page.getByRole("dialog");
    await item.click();
    await dialog.getByRole("button", { name: "Reschedule task" }).click();
    const deadline = dialog.getByLabel(/New deadline/);
    const original = await deadline.inputValue();
    await deadline.fill("2032-01-12T13:15");
    await dialog.getByText("Save deadline").click();
    await expect(dialog).toHaveCount(0);
    await page.reload();
    await page.getByRole("button", { name: "Timeline", exact: true }).click();
    await item.click();
    await dialog.getByRole("button", { name: "Reschedule task" }).click();
    await expect(deadline).toHaveValue("2032-01-12T13:15");
    await dialog.getByLabel("Restore original deadline rule").check();
    await expect(deadline).toHaveValue(original);
    await dialog.getByText("Save deadline").click();
    await expect(dialog).toHaveCount(0);
    const restored = (await (await page.request.get("/api/v1/demo/events", { headers })).json())[0]
      .lifecycle;
    expect(restored.nodes[1].override).toBeNull();
    expect(restored.nodes[1].due).toBe(life.nodes[1].due);
    expect(restored.start).toBe(life.start);
  } finally {
    await page.request.delete("/api/v1/team", { headers });
  }
});

test("sidebar profile and private picture persist across sign-in", async ({
  page,
  browser,
}, info) => {
  await login(page, "alex");
  const menu = page.getByRole("button", { name: /Account menu/ });
  await menu.click();
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  const root = page.locator("html");
  const appearance = page.getByRole("radiogroup", { name: "Appearance" });
  await expect(appearance.getByRole("radio", { name: "Automatic" })).toBeChecked();
  await page.emulateMedia({ colorScheme: "light" });
  const accents = page.getByRole("radiogroup", { name: "Accent" });
  await expect(accents.getByRole("radio", { name: "Blue" })).toBeChecked();
  await expect(root).toHaveCSS("accent-color", "rgb(25, 62, 115)");
  await appearance.getByText("Dark", { exact: true }).click();
  await expect(root).toHaveCSS("accent-color", "rgb(144, 202, 255)");
  await accents.getByText("Rose", { exact: true }).click();
  await expect(root).toHaveCSS("accent-color", "rgb(255, 153, 187)");
  await expect(root).toHaveCSS("color-scheme", "dark");
  await page.reload();
  await expect(appearance.getByRole("radio", { name: "Dark" })).toBeChecked();
  await expect(accents.getByRole("radio", { name: "Rose" })).toBeChecked();
  await accents.getByText("Blue", { exact: true }).click();
  await expect(root).toHaveCSS("background-color", "rgb(17, 20, 30)");
  await page.screenshot({ path: info.outputPath("dark-settings.png") });
  await page.emulateMedia({ colorScheme: "dark" });
  await appearance.getByText("Light", { exact: true }).click();
  await expect(root).toHaveCSS("color-scheme", "light");
  await appearance.getByText("Automatic", { exact: true }).click();
  await expect(root).toHaveCSS("color-scheme", "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root).toHaveCSS("color-scheme", "light");
  await menu.click();
  await page.getByRole("link", { name: "Profile", exact: true }).click();
  await page.getByLabel("Username").fill("alex.m");
  await page.getByLabel("Contact email").fill("contact@example.test");
  await page.getByRole("textbox", { name: "Details", exact: true }).fill("Producer");
  await page
    .getByLabel("Profile picture")
    .setInputFiles({ name: "avatar.png", mimeType: "image/png", buffer: await page.screenshot() });
  await expect(page.locator(".photoInput img")).toBeVisible();
  await page.getByText("Save changes").click();
  await expect(page.getByText("Profile saved")).toBeVisible();
  const image = await menu.locator("img").getAttribute("src");
  expect(image).toBeTruthy();
  const other = await browser.newPage();
  try {
    await login(other, "sam");
    expect((await other.request.get(image ?? "")).status()).toBe(404);
  } finally {
    await other.close();
  }
  await menu.click();
  await page.getByText("Sign out", { exact: true }).click();
  await expect(page.getByText("Welcome back")).toBeVisible();
  await page.context().clearCookies();
  await login(page, "alex");
  await menu.click();
  await page.getByRole("link", { name: "Profile", exact: true }).click();
  await expect(page.getByLabel("Username")).toHaveValue("alex.m");
  await expect(page.getByLabel("Contact email")).toHaveValue("contact@example.test");
  await expect(page.getByRole("textbox", { name: "Details", exact: true })).toHaveValue("Producer");
  await expect(menu.locator("img")).toHaveAttribute("src", image ?? "");
  await page.screenshot({ path: info.outputPath("profile.png") });
  await page.getByText("Remove", { exact: true }).click();
  await page.getByLabel("Contact email").fill("alex@example.test");
  await page.getByText("Save changes").click();
  await expect(page.getByText("Profile saved")).toBeVisible();
  await expect(menu.locator("img")).toHaveCount(0);
});

test("Duplicate opens the latest published blueprint and saves an independent draft", async ({
  page,
}) => {
  await login(page, "alex");
  const origin = "http://127.0.0.1:5174";
  const org = (
    await (
      await page.request.post("/api/v1/organisations", {
        headers: { origin },
        data: { name: `Duplicate ${randomUUID()}` },
      })
    ).json()
  ).id;
  const headers = { origin, "x-organisation": org };
  const url = "/api/v1/workflow/blueprints";
  const plans = async () => (await page.request.get(url, { headers })).json();
  async function version(base: string | null, name: string, publish = true) {
    const result = await page.request.post(url, {
      headers,
      data: {
        base,
        name,
        fields: [
          { key: "froom", label: "Room", type: "text", required: false, options: [], preset: name },
        ],
        steps: [
          { title: "Production", role: null, offset: 0 },
          { title: name, role: null, offset: -4, description: "Brief" },
          { title: "Check rig", role: null, offset: -1, needs: [1] },
        ],
      },
    });
    expect(result.ok(), await result.text()).toBeTruthy();
    const { id } = await result.json();
    if (publish)
      expect(
        (
          await page.request.post("/api/v1/workflow/status", {
            headers,
            data: { id, action: "publish" },
          })
        ).ok(),
      ).toBeTruthy();
    return id;
  }
  try {
    const first = await version(null, "First");
    await page.goto(`/${org}/blueprints`);
    const duplicate = page.getByRole("button", { name: "Duplicate", exact: true });
    await expect(duplicate).toBeVisible();
    const second = await version(first, "Published show");
    await version(second, "In progress", false);
    const before = await plans();
    await duplicate.click();
    const dialog = page.getByRole("dialog", { name: "Blueprint editor" });
    await expect(dialog.getByLabel("Blueprint name")).toHaveValue("Copy of Published show");
    await expect(dialog.locator(".stepSummary strong")).toHaveText([
      "Production",
      "Published show",
      "Check rig",
    ]);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    expect(await plans()).toEqual(before);
    await page.getByText("Show archived versions").click();
    await expect(duplicate).toHaveCount(1);
    await duplicate.click();
    await dialog.getByLabel("Blueprint name").fill("Festival");
    await dialog.locator(".stepSummary").filter({ hasText: "Check rig" }).click();
    await dialog.getByRole("textbox", { name: "Name", exact: true }).fill("Inspect rig");
    await dialog.getByRole("button", { name: "Save draft" }).click();
    await expect(dialog).toHaveCount(0);
    const after = await plans();
    expect(after).toHaveLength(4);
    expect(after).toEqual(expect.arrayContaining(before));
    const original = before.find((p: { id: string }) => p.id === second);
    const copy = after.find((p: { name: string }) => p.name === "Festival");
    expect(copy.blueprint).not.toBe(original.blueprint);
    expect(copy).toMatchObject({
      revision: 1,
      status: "draft",
      fields: original.fields,
      steps: [original.steps[0], original.steps[1], { ...original.steps[2], title: "Inspect rig" }],
    });
  } finally {
    await page.request.delete("/api/v1/team", { headers });
  }
});

test("dragging into a checkpoint redirects downstream prerequisites after reopening", async ({
  page,
}) => {
  await login(page, "alex");
  const origin = "http://127.0.0.1:5174";
  const { id } = await (
    await page.request.post("/api/v1/organisations", {
      headers: { origin },
      data: { name: `Editor ${randomUUID()}` },
    })
  ).json();
  const headers = { origin, "x-organisation": id };
  try {
    await page.goto(`/${id}/blueprints`);
    await page.getByText("New blueprint", { exact: true }).click();
    const editor = page.getByRole("dialog", { name: "Blueprint editor" });
    await editor.getByLabel("Blueprint name").fill("Production");
    await editor.getByRole("button", { name: "Add checkpoint" }).click();
    await editor.getByRole("textbox", { name: "Name", exact: true }).fill("Design review");
    const target = editor.locator(".step-checkpoint > .stepSummary");
    await target.click();
    await expect(editor.locator(".stepDetails")).toHaveCount(0);
    const grip = editor.getByRole("button", { name: "Move Produce artwork" });
    await grip.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await grip.dragTo(target);
    await expect(editor.locator(".step-checkpoint .step-task")).toContainText("Produce artwork");
    await editor.getByRole("button", { name: "Save draft" }).click();
    await expect(editor).toHaveCount(0);
    await page.reload();
    await page.getByRole("button", { name: "Edit draft" }).click();
    await editor.locator(".stepSummary").filter({ hasText: "Approve artwork" }).click();
    await expect(editor.locator(".prereqTrigger").filter({ hasText: "Design review" })).toHaveCount(
      1,
    );
    await editor.getByRole("button", { name: "Prerequisites", exact: true }).click();
    const review = editor.getByRole("checkbox", { name: /Design review/ });
    await expect(review).toBeChecked();
    await expect(review).toBeEnabled();
    await expect(editor.getByRole("checkbox", { name: /Produce artwork/ })).toBeDisabled();
  } finally {
    await page.request.delete("/api/v1/team", { headers });
  }
});
