import { createServer } from "node:http";
import { once } from "node:events";
import { expect, test, vi } from "vitest";
import { connect } from "../../packages/db/src";
import { runtime } from "../api/src/config";
import handler from "./handler";
import { database, runJobs } from "./runtime";

vi.mock("./runtime", () => ({ database: vi.fn(), runJobs: vi.fn() }));

test("Vercel forwards paths, auth and POST bodies and only drains after successful writes", async () => {
  const db = connect();
  vi.mocked(database).mockResolvedValue(db);
  const server = createServer(handler);
  server.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw Error("Missing port");
    const base = `http://127.0.0.1:${address.port}`;
    expect((await fetch(`${base}/api/ready`)).status).toBe(200);
    expect((await fetch(`${base}/api/v1/me`)).status).toBe(401);
    expect((await fetch(`${base}/api/handler?__arc=v1/me`)).status).toBe(401);
    expect((await fetch(`${base}/api/handler?__arc=ready`)).status).toBe(200);
    const headers = { origin: runtime.origin, "content-type": "application/json" };
    const url = `${base}/api/v1/organisations`;
    expect((await fetch(url, { method: "POST", headers, body: "{}" })).status).toBe(401);
    expect(runJobs).not.toHaveBeenCalled();
    const { digest, session } = await import("../api/src/auth");
    await db.$client.query(
      "insert into sessions(hash,actor,expires) values ($1,$2,now()+interval '1 minute')",
      [digest("branch-test"), "11111111-1111-4111-8111-111111111110"],
    );
    const response = await fetch(url, {
      method: "POST",
      headers: { ...headers, cookie: `${session}=branch-test` },
      body: JSON.stringify({ name: "Branch test" }),
    });
    expect(response.ok).toBe(true);
    expect(await response.json()).toHaveProperty("id");
    expect(runJobs).toHaveBeenCalledWith(false);
  } finally {
    server.close();
    await db.$client.end();
  }
});
