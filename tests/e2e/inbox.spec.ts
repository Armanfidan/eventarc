import { watchMail } from "./mail";
import { expect, test } from "@playwright/test";
import { today } from "../../packages/workflow/src/calendar";

test("Authenticated stream, assignment links and previewed reminders reach the inbox and Mailpit", async ({
  page,
  request,
}, info) => {
  const poll = process.env.VITE_UPDATES === "poll";
  test.setTimeout(poll ? 100000 : 50000);
  page.setDefaultTimeout(8000);
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.locator("#username").fill("alex");
  await page.locator("#password").fill("local-demo-only");
  await page.locator("#kc-login").click();
  await page.waitForURL("http://127.0.0.1:5174/");
  const origin = "http://127.0.0.1:5174";
  const headers = { origin, "x-organisation": "" };
  const api = async (path: string, data: unknown) => {
    const response = await page.request.post(`/api/v1/${path}`, { headers, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const org = (await api("organisations", { name: "Inbox test" })).id;
  headers["x-organisation"] = org;
  const name = "Soundcheck & Lights";
  const reminders = await watchMail(request, `eventArc · ${name} · reminder`);
  try {
    const version = (
      await api("workflow/blueprints", {
        base: null,
        name: "Production",
        steps: [
          { title: "Ready", offset: 0, role: null },
          {
            title: "Book audio engineer",
            members: ["11111111-1111-4111-8111-111111111110"],
            role: null,
            offset: 0,
          },
        ],
      })
    ).id;
    await api("workflow/status", { action: "publish", id: version });
    const event = (
      await api("demo/events", {
        organisation: org,
        name,
        venue: "Studio",
        cover: 1,
        day: today().add({ days: 1 }).toString(),
        version,
      })
    ).id;
    const stream = page.waitForResponse((r) =>
      poll
        ? r.url().endsWith("/workflow/changes") && r.ok()
        : r.url().endsWith("/workflow/stream") &&
          r.headers()["content-type"]?.includes("text/event-stream"),
    );
    await page.goto(`/${org}/inbox`);
    await stream;
    await expect(page.getByText("You’re all caught up.")).toBeVisible();
    await api(`demo/events/${event}/activate`, {});
    await expect(page.locator(".noticeToast")).toContainText("New assignment", {
      timeout: poll ? 25000 : 5000,
    });
    await page.locator(".noticeToast").getByLabel("Dismiss notification").click();
    await page.getByRole("button", { name: /assignment.*Book audio engineer/i }).click();
    await expect(
      page.getByRole("dialog").getByRole("heading", { name: "Book audio engineer" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Details", exact: true }).click();
    await page.getByRole("button", { name: "Automation" }).click();
    await page.getByLabel(/Remind assignees/).fill("72");
    await page.getByText("Preview deliveries").click();
    await expect(page.locator(".schedulePreview")).toContainText("Alex Morgan");
    await page.screenshot({ path: info.outputPath("schedule.png") });
    await page.getByText("Save schedule").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("link", { name: /Inbox/ }).click();
    await expect(page.locator(".noticeRow")).toHaveCount(2, { timeout: poll ? 45000 : 21000 });
    await page.setViewportSize({ width: 390, height: 850 });
    await page.screenshot({ path: info.outputPath("inbox.png"), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await page.getByText("Mark all read").click();
    await expect(page.getByRole("link", { name: "Inbox, 0 unread" })).toBeVisible();
    await page.getByText("Settings", { exact: true }).click();
    await page.getByLabel("Email assignments and pings").check();
    await expect(page.getByLabel("Email assignments and pings")).toBeChecked();
    await expect(page.getByLabel("Email assignments and pings")).toBeEnabled();
    await page.reload();
    await page.getByText("Settings", { exact: true }).click();
    await expect(page.getByLabel("Email assignments and pings")).toBeChecked();
    let mail = "";
    await expect
      .poll(
        async () => {
          const found = await reminders();
          mail = found[0]?.ID;
          return found.length;
        },
        { timeout: 6000 },
      )
      .toBe(1);
    const message = await (
      await request.get(`http://127.0.0.1:58025/api/v1/message/${mail}`)
    ).json();
    expect(message.Text).toContain(name);
    expect(message.HTML).toContain(">Open Soundcheck &amp; Lights</a>");
    expect(message.HTML).toContain(`/${org}/events/${event}?task=`);
    expect(message.Text).toContain(`/${org}/events/${event}?task=`);
  } finally {
    await page.request.delete("/api/v1/team", { headers });
  }
});
