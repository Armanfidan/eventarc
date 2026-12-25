import { expect, test } from "@playwright/test";
import type { Graph } from "../../packages/workflow/src/graph";

test("150 work items, cross-role dependencies and keyboard changes", async ({ page }, info) => {
  test.setTimeout(60000);
  page.setDefaultTimeout(7000);
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.locator("#username").fill("alex");
  await page.locator("#password").fill("local-demo-only");
  await page.locator("#kc-login").click();
  await page.waitForURL("http://127.0.0.1:5174/");
  const headers = { origin: "http://127.0.0.1:5174", "x-organisation": "" };
  async function api(path: string, data?: unknown, method = data ? "POST" : "GET", expected = 200) {
    const res = await page.request.fetch(`/api/v1/${path}`, { method, headers, data });
    expect(res.status(), await res.text()).toBe(expected);
    return res.json();
  }
  const org = (await api("organisations", { name: "Lifecycle test" })).id;
  headers["x-organisation"] = org;
  try {
    for (const name of ["Design", "Production"])
      await api("team/roles", { name, parent: null, id: null });
    const { roles, members } = await api("team");
    const steps = Array.from({ length: 150 }, (_, i) => ({
      kind: i === 3 ? "checkpoint" : i % 10 ? "task" : "milestone",
      title: `Work ${i}`,
      role: roles[i % 2].id,
      ...(i === 11 ? { members: [members[0].id] } : {}),
      ...(i === 1 ? { extraRoles: [roles[0].id], members: [members[0].id] } : {}),
      parent: i === 4 || i === 5 ? 3 : i % 10 ? i - (i % 10) : null,
      gate: i >= 140 ? "closure" : "delivery",
      offset: i - 160,
      needs: i === 4 ? [] : i === 6 ? [3] : i % 10 > 1 ? [i - 1] : [],
      anchor: i % 10 === 3 ? i - 1 : "start",
    }));
    steps[140].needs = [130];
    const version = (await api("workflow/blueprints", { base: null, name: "Large show", steps }))
      .id;
    const blueprint = (await api("workflow/blueprints"))[0];
    const plan = await api(`workflow/blueprints/${blueprint.blueprint}/graph?version=${version}`);
    expect(plan.nodes).toHaveLength(153);
    await api("workflow/status", { id: version, action: "publish" });
    const event = (
      await api(
        "demo/events",
        {
          name: "Large show",
          venue: "Hall",
          day: "2032-01-20",
          organisation: org,
          version,
          cover: 2,
        },
        "POST",
        201,
      )
    ).id;
    await api(`demo/events/${event}/activate`, {});
    const path = `workflow/events/${event}`;
    const graph: Graph = await api(`${path}/graph`);
    const [goal, first, second] = graph.nodes;
    expect(graph.nodes).toHaveLength(153);
    expect(new Set(graph.edges.map((e) => e.kind)).size).toBe(5);
    expect((await api(`${path}/graph/tasks/${first.id}`)).impact).toContain(goal.id);
    const edge = { revision: graph.revision, source: second.id, target: first.id };
    await api(`${path}/graph/validate`, edge, "POST", 400);
    await api(`${path}/graph/validate`, { ...edge, source: graph.nodes[12].id });
    async function checkLifecycleLinks() {
      await expect(
        page.locator(
          '.graphUI option[value="completion"], .graphHint span:has-text("Completion"), .graphCanvas .react-flow__edge-path[style*=dasharray]',
        ),
      ).toHaveCount(0);
    }
    await page.goto(`/${org}/events/${event}?view=Lifecycle`);
    await expect(page.locator(".flowNode")).toHaveCount(18);
    await expect(page.locator(".react-flow__attribution")).toHaveCount(0);
    await expect(page.locator(".react-flow__handle-top")).toHaveCount(18);
    const before = graph.nodes[130].id,
      after = graph.nodes[140].id;
    const stage = `${event}:delivery`;
    const arrow = (from: string, to: string) =>
      page.locator(`.react-flow__edge[data-id="${from}-${to}"]`);
    async function checkStageArrows() {
      await expect(arrow(before, stage)).toBeAttached();
      await expect(arrow(stage, after)).toBeAttached();
      await expect(arrow(before, after)).toHaveCount(0);
    }
    await checkStageArrows();
    const picker = page.getByLabel("Relationships");
    if (await page.evaluate(() => CSS.supports("appearance:base-select"))) {
      await picker.click();
      await expect(picker).toHaveJSProperty("value", "workflow");
      await page.screenshot({ path: info.outputPath("picker.png") });
      await page.keyboard.press("Escape");
    }
    await expect(page.getByRole("button", { name: /^Expand Work/ })).toHaveCount(0);
    await page.getByLabel("Search workflow").fill("Work 11");
    await expect(page.locator(".flowNode[aria-label='Work 11']")).toHaveCount(0);
    await expect(page.locator(".flowNode[aria-label='Work 10']")).toHaveCount(1);
    await page.getByLabel("Search workflow").clear();
    await checkLifecycleLinks();
    const started = performance.now();
    await page.getByRole("button", { name: "Full workflow" }).click();
    await expect(page.locator(".flowNode")).toHaveCount(153, { timeout: 12000 });
    await checkLifecycleLinks();
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    console.log(
      info.project.name,
      "150 work items, full graph (ms)",
      Math.round(performance.now() - started),
    );
    await checkStageArrows();
    await picker.selectOption("requires");
    await expect(arrow(before, after)).toBeAttached();
    await picker.selectOption("workflow");
    await page.getByRole("button", { name: "Role lanes" }).click();
    expect(goal.owner).toContain("Production");
    expect(goal.owner).toContain("Design");
    await expect(page.locator(".lane")).toHaveCount(3, { timeout: 12000 });
    const shared = page.getByRole("button", { name: "Work 1", exact: true });
    await expect(shared).toHaveCount(3);
    await expect(page.locator(".sharedBridge")).toHaveCount(3);
    const positions = await shared.evaluateAll((cards) =>
      cards.map((card) => {
        const rect = card.getBoundingClientRect();
        return { x: rect.left, y: rect.top };
      }),
    );
    expect(new Set(positions.map((p) => p.x)).size).toBe(3);
    expect(new Set(positions.map((p) => p.y)).size).toBe(1);
    await expect(shared.locator("small")).toHaveText([/^Production/, /^Design/, /^Alex Morgan/]);
    await expect(page.locator(".flowGroup.milestone")).toHaveCount(15);
    await expect(page.locator(".flowGroup.checkpoint")).toHaveCount(1);
    const bounds = async (i: number) =>
      page.locator(`.react-flow__node:has(> [aria-label="Work ${i}"])`).evaluate((el) => {
        const { left, right, top, bottom } = el.getBoundingClientRect();
        return { left, right, top, bottom };
      });
    const milestone = await bounds(0),
      checkpoint = await bounds(3);
    for (const [outer, inner] of [
      [milestone, checkpoint],
      [checkpoint, await bounds(4)],
      [checkpoint, await bounds(5)],
    ]) {
      expect(inner.left).toBeGreaterThan(outer.left);
      expect(inner.right).toBeLessThan(outer.right);
      expect(inner.top).toBeGreaterThan(outer.top);
      expect(inner.bottom).toBeLessThan(outer.bottom);
    }
    expect((await bounds(4)).left).not.toBe((await bounds(5)).left);
    expect((await bounds(2)).bottom).toBeLessThan(checkpoint.top);
    expect((await bounds(6)).top).toBeGreaterThan(checkpoint.bottom);
    expect((await bounds(10)).top).toBeGreaterThan(milestone.bottom);
    await expect(page.locator(".anchor")).toHaveCount(0);
    await expect(page.locator(".stageBoundary")).toHaveText(["Start", "Event Complete", "End"]);
    await expect(page.locator(".react-flow__edge")).toHaveCount(
      graph.edges.filter((e) => e.kind === "requires").length,
    );
    const boundaries = await page.locator(".stageBoundary").evaluateAll((els) =>
      els.map((el) => ({
        top: el.getBoundingClientRect().top,
        bottom: el.getBoundingClientRect().bottom,
        style: getComputedStyle(el, "::after").borderTopStyle,
      })),
    );
    expect(boundaries.every((b) => b.style === "dashed")).toBe(true);
    const work = await page.locator(".flowNode").evaluateAll((els) =>
      els.map((el) => ({
        number: Number(el.getAttribute("aria-label")?.split(" ")[1]),
        top: el.getBoundingClientRect().top,
        bottom: el.getBoundingClientRect().bottom,
      })),
    );
    expect(work).toHaveLength(153);
    for (const card of work) {
      const phase = card.number >= 140 ? 1 : 0;
      expect(card.top).toBeGreaterThan(boundaries[phase].bottom);
      expect(card.bottom).toBeLessThan(boundaries[phase + 1].top);
    }
    await checkLifecycleLinks();
    await shared.last().press("Enter");
    await expect(page.locator(".chosen .flowNode")).toHaveCount(3);
    await expect(page.locator(".inspectHead h3")).toHaveText("Work 1");
    await expect(page.locator(".related")).toContainText(["Downstream impact"]);
    await page.screenshot({ path: info.outputPath("lanes.png") });
    await page.getByLabel("Lifecycle range").selectOption("pre");
    await expect(page.locator(".stageBoundary")).toHaveText(["Start", "Event Complete"]);
    await expect(page.locator(".flowNode")).toHaveCount(143);
    await page.getByLabel("Lifecycle range").selectOption("full");
    await page.setViewportSize({ width: 390, height: 840 });
    await expect(page.getByRole("button", { name: "List", exact: true })).toHaveCount(0);
    await page.getByLabel("Search workflow").fill("Work 4");
    await expect(page.locator(".flowGroup.checkpoint")).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Work 0", exact: true })).toBeAttached();
    await page.getByLabel("Search workflow").fill("Work 11");
    await checkLifecycleLinks();
    const pair = page.getByRole("button", { name: "Work 11", exact: true });
    await expect(pair).toHaveCount(2);
    await pair.last().press("Enter");
    await expect(
      page.getByLabel("New prerequisite").locator(`option[value="${second.id}"]`),
    ).toHaveCount(0);
    await page.getByLabel("New prerequisite").selectOption(goal.id);
    await page.getByRole("button", { name: "Add prerequisite" }).press("Enter");
    await expect(page.getByRole("button", { name: "Remove Work 0", exact: true })).toBeVisible();
    await expect(page.locator(".related").filter({ hasText: "Predecessors" })).toContainText(
      "Work 0",
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await page.getByRole("button", { name: "Tasks", exact: true }).click();
    await page.getByPlaceholder("Search tasks").fill("Work 11");
    await expect(page.locator(".workRow").first()).toContainText("Waiting for Work 0");
    const updated = await api(`${path}/graph`);
    const edit = { source: goal.id, target: graph.nodes[11].id, revision: updated.revision };
    await api(`${path}/dependencies`, { ...edit, revision: graph.revision }, "DELETE", 409);
    await api(`${path}/dependencies`, edit, "DELETE");
    expect((await api(`${path}/graph/tasks/${edit.target}`)).predecessors).toEqual([]);
  } finally {
    await api("team", undefined, "DELETE");
  }
});
