import { finished } from "node:stream/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { waitUntil } from "@vercel/functions";
import { buildApp } from "../api/src/app";
import { database, runJobs } from "./runtime";

let app: ReturnType<typeof buildApp> | undefined;
export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const db = await database();
  app ??= buildApp(db, false, true);
  const server = (await app).server;
  // Some development adapters expose the rewrite destination instead of the original URL.
  const url = new URL(req.url ?? "/", "https://eventarc.invalid");
  if (url.pathname === "/api/handler") {
    const path = url.searchParams.get("__arc") ?? "";
    if (path === "ready" || /^v1\/[a-zA-Z0-9_/-]+$/.test(path)) {
      url.searchParams.delete("__arc");
      req.url = `/api/${path}${url.search}`;
    }
  }
  if (req.url?.split("?")[0] === "/api/ready") req.url = "/ready";
  const sent = finished(res, { cleanup: true });
  if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method ?? "")) {
    waitUntil(
      sent
        .then(async () => {
          if (res.statusCode >= 200 && res.statusCode < 300) await runJobs(false);
        })
        .catch(() => console.error("Mail pending scheduled retry")),
    );
  }
  server.emit("request", req, res);
  await sent;
}
