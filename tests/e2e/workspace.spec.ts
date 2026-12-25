import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { eq } from "drizzle-orm";
import { connect } from "../../packages/db/src";
import { events } from "../../packages/db/src/schema";
import { today } from "../../packages/workflow/src/calendar";

for (const width of [1360, 390]) {
  test(`Event planning at ${width}px`, async ({ page }, testInfo) => {
    const name = `Test ${randomUUID()}`;
    const db = connect();
    try {
      await page.emulateMedia({ reducedMotion: width === 390 ? "reduce" : "no-preference" });
      await page.setViewportSize({ width, height: 860 });
      await page.goto("/");
      await page.getByRole("link", { name: "Sign in" }).click();
      await page.locator("#username").fill("alex");
      await page.locator("#password").fill("local-demo-only");
      await page.locator("#kc-login").click();
      await expect(page.getByRole("heading", { name: "Events", exact: true })).toBeVisible();
      await page.getByRole("link", { name: "Skip to workspace" }).press("Enter");
      await expect(page.getByRole("main")).toBeFocused();
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: testInfo.outputPath("workspace.png") });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      await page.getByRole("button", { name: /Afterglow/ }).click();
      await expect(page.getByText("Task deadlines")).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath("overview.png") });
      const switchTab = async (name: string, direction: number) => {
        const offset = await page
          .getByRole("button", { name, exact: true })
          .evaluate(async (button) => {
            (button as HTMLButtonElement).click();
            for (let i = 0; i < 30 && button.getAttribute("aria-pressed") !== "true"; i++)
              await new Promise(requestAnimationFrame);
            const effect = document.querySelector(".tabContent")?.getAnimations()[0]?.effect;
            return effect instanceof KeyframeEffect
              ? parseFloat(String(effect.getKeyframes()[0].translate))
              : 0;
          });
        expect(Math.sign(offset)).toBe(width === 390 ? 0 : direction);
      };
      await switchTab("Timeline", 1);
      await switchTab("Overview", -1);
      await switchTab("Timeline", 1);
      await expect(page.getByText("Production timeline")).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath("timeline.png"), fullPage: true });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      await page.getByRole("button", { name: "Lifecycle", exact: true }).click();
      await expect(page.locator(".flowNode").first()).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath("flow.png"), fullPage: true });
      await page.getByLabel("Lifecycle range").selectOption("pre");
      await expect(page.getByRole("button", { name: "End", exact: true })).toHaveCount(0);
      await page.getByLabel("Lifecycle range").selectOption("full");
      await expect(page.getByRole("button", { name: "End", exact: true })).toHaveCount(1);
      const connectors = page.locator(".graphCanvas .react-flow__edge-path");
      async function checkConnectors() {
        // Event Complete replaces the direct cross-stage prerequisite arrow.
        await expect(connectors).toHaveCount(7);
        // A perfectly vertical SVG path has a zero-width bounding box.
        await expect
          .poll(() =>
            connectors.evaluateAll(
              (paths) =>
                paths.filter((path) => {
                  const style = getComputedStyle(path);
                  return (
                    path instanceof SVGPathElement &&
                    path.getTotalLength() > 0 &&
                    style.visibility === "visible" &&
                    style.stroke !== "none" &&
                    style.display !== "none"
                  );
                }).length,
            ),
          )
          .toBe(7);
      }
      await checkConnectors();
      const expand = page.getByRole("button", { name: "Expand lifecycle" });
      await expand.click();
      const fullscreen = page.locator(".graphUI:popover-open");
      await expect(fullscreen).toBeVisible();
      await expect(fullscreen).toHaveCSS("height", "860px");
      await fullscreen.evaluate((el) =>
        Promise.allSettled(el.getAnimations().map((a) => a.finished)),
      );
      await checkConnectors();
      await page.screenshot({ path: testInfo.outputPath("expanded.png") });
      if (width === 390) await page.getByRole("button", { name: "Restore lifecycle" }).click();
      else await page.keyboard.press("Escape");
      await expect(fullscreen).toHaveCount(0);
      await expect(expand).toBeFocused();
      await checkConnectors();
      await page.getByRole("button", { name: "Role lanes" }).click();
      await page.getByLabel("Graph status").selectOption("Blocked");
      await expect(page.locator(".flowNode").first()).toContainText("Blocked");
      await page.getByText("All events").click();
      await page.getByRole("button", { name: "New event" }).click();
      await page
        .getByRole("combobox", { name: "Blueprint", exact: true })
        .selectOption({ label: "Venue confirmation · v1" });
      await page.getByLabel("Event name").fill(name);
      await page.getByLabel("Event date").fill(today().add({ days: 90 }).toString());
      await page.getByRole("textbox", { name: "Venue" }).fill("The Hall");
      const preview = page.locator(".newEvent .workflowSteps");
      const step = preview
        .locator(".stepSummary")
        .filter({ hasText: "Sign venue agreement" })
        .first();
      await expect(step.locator("time")).toHaveText(/\d{4}-\d{2}-\d{2} · \d{2}:\d{2}/);
      await step.click();
      await expect(preview.getByText("Prerequisites", { exact: true })).toBeVisible();
      await page.locator("dialog").evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      });
      await page.screenshot({ path: testInfo.outputPath("preview.png"), animations: "disabled" });
      const collapsing = await step.evaluate(async (button) => {
        (button as HTMLButtonElement).click();
        await new Promise(requestAnimationFrame);
        const details = button.parentElement?.querySelector(".stepDetails[inert]");
        return (
          details
            ?.getAnimations()
            .some(
              (a) => a instanceof CSSTransition && a.transitionProperty === "grid-template-rows",
            ) ?? false
        );
      });
      expect(collapsing).toBe(width !== 390);
      await step.press("Enter");
      await expect(preview.locator(".stepDetails:not([inert])")).toBeVisible();
      await step.press("Enter");
      await expect(preview.locator(".stepDetails")).toHaveCount(0);
      await page.getByRole("button", { name: "Show lifecycle" }).click();
      await expect(page.locator(".newEvent .flowNode").first()).toBeVisible();
      expect(await page.locator("dialog").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
        true,
      );
      await page.getByRole("button", { name: "Hide lifecycle" }).click();
      await expect(page.locator(".coverPreview svg.cover")).toBeVisible();
      await page.getByLabel("Cover", { exact: true }).setInputFiles({
        name: "test.png",
        mimeType: "image/png",
        buffer: await page.screenshot(),
      });
      await expect(page.locator(".coverPreview img")).toBeVisible();
      await page.getByRole("button", { name: "Save draft" }).click();
      await expect(
        page.getByRole("button", { name: "Confirm the venue", exact: true }),
      ).toBeDisabled();
      await expect
        .poll(() =>
          page.locator(".poster img").evaluate((img: HTMLImageElement) => img.naturalWidth),
        )
        .toBeGreaterThan(0);
      await page.getByRole("button", { name: "Details", exact: true }).click();
      await page.getByRole("button", { name: "Automation" }).press("Enter");
      await expect(page.getByRole("dialog", { name: "Event automation" })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await page.getByText("Edit details").click();
      await page.getByRole("button", { name: "Remove", exact: true }).click();
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Keep editing" }).click();
      await expect(page.locator(".coverPreview svg.cover")).toBeVisible();
      await page.getByLabel("Description").fill("Capacity agreed");
      await page.getByText("Save details").click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.locator(".poster svg.cover")).toBeVisible();
      await expect(page.getByText("Capacity agreed", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Overview", exact: true }).click();
      await page.getByText("Activate event").click();
      await page.getByText("Add task", { exact: true }).click();
      await expect(page.getByRole("button", { name: "Assignees" })).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath("new-task.png") });
      await page.getByRole("button", { name: "Close", exact: true }).click();
      const task = page.getByRole("button", { name: "Confirm the venue", exact: true });
      await task.click();
      await expect(task).toHaveAttribute("aria-pressed", "true");
      await page.reload();
      await expect(task).toHaveAttribute("aria-pressed", "true");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "List view" }).click();
      await page.getByLabel("Search events").fill(name);
      await expect(page.getByRole("heading", { name })).toBeVisible();
      const navigate = async (name: RegExp, direction: number) => {
        const offset = await page.getByRole("link", { name }).evaluate(async (link) => {
          (link as HTMLElement).click();
          for (let i = 0; i < 30 && link.getAttribute("aria-current") !== "page"; i++)
            await new Promise(requestAnimationFrame);
          const effect = document.querySelector("main.wrap")?.getAnimations()[0]?.effect;
          return effect instanceof KeyframeEffect
            ? parseFloat(String(effect.getKeyframes()[0].translate).split(" ")[1])
            : 0;
        });
        expect(Math.sign(offset)).toBe(width === 390 ? 0 : direction);
      };
      await navigate(/My work/, 1);
      await navigate(/^Events$/, -1);
      await navigate(/My work/, 1);
      const row = page.locator(".taskRow").filter({ hasText: name });
      await row.locator(".openWork").click();
      const modal = page.getByRole("dialog", { name: "Sign venue agreement" });
      await expect(modal).toBeVisible();
      await expect(modal.getByRole("link", { name: "Show in project" })).toBeVisible();
      await modal.getByLabel("Comment").fill("Draft note");
      await page.mouse.click(5, 5);
      await page.getByRole("button", { name: "Keep editing" }).click();
      await expect(modal.getByLabel("Comment")).toHaveValue("Draft note");
      await modal.getByLabel("Comment").fill("");
      await page.screenshot({ path: testInfo.outputPath("task-popup.png") });
      await page.mouse.click(5, 5);
      await expect(row.locator(".openWork")).toBeFocused();
      await page.getByLabel("Organisation").selectOption("/lone");
      await expect(page.getByLabel("Organisation")).toHaveValue("/lone");
      await expect(page.getByText(name)).toHaveCount(0);
    } finally {
      await db.delete(events).where(eq(events.name, name));
      await db.$client.end();
    }
  });
}
