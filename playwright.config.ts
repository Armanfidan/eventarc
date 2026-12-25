import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "@playwright/test";

// Give Nightly its own macOS application support directory on fresh Macs.
function firefoxOptions() {
  if (process.platform !== "darwin") return {};
  const home = resolve(".playwright/firefox");
  for (const dir of ["Application Support", "Caches"])
    mkdirSync(resolve(home, "Library", dir, "Firefox/Profiles"), { recursive: true });
  return { env: { ...process.env, HOME: home, CFFIXED_USER_HOME: home } as Record<string, string> };
}
export default defineConfig({
  testDir: "tests/e2e",
  workers: 1,
  projects: [
    {
      name: "chromium",
      use: { browserName: "chromium", channel: process.env.PW_CHANNEL ?? "chrome" },
    },
    { name: "firefox", use: { browserName: "firefox", launchOptions: firefoxOptions() } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
  use: {
    baseURL: "http://127.0.0.1:5174",

    screenshot: "only-on-failure",
  },
  webServer: [
    { command: "node --import tsx apps/worker/src/main.ts", wait: { stdout: /Worker ready/ } },
    {
      command: "API_PORT=3101 node --import tsx apps/api/src/main.ts",
      url: "http://127.0.0.1:3101/ready",
    },
    { command: "API_PORT=3101 vite apps/web --port 5174", url: "http://127.0.0.1:5174" },
  ],
});
