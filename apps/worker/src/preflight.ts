import { runtime } from "../../api/src/config";
import { discoverIdentity } from "../../api/src/auth";
import { verifyHosted } from "../../../packages/db/src/hosted";
import { connectRuntime } from "../../../packages/db/src";
import { transport } from "./transport";
if (!runtime.hosted) throw Error("Hosted configuration required");
const db = connectRuntime();
let stage = "database";
try {
  await verifyHosted(db.$client);
  stage = "OIDC discovery";
  await discoverIdentity();
  stage = "SMTP connection";
  const { smtp } = transport(true);
  try {
    await smtp.verify();
  } finally {
    smtp.close();
  }
  console.log("Database, identity discovery and SMTP connection verified. No email sent.");
} catch {
  console.error("Hosted preflight failed during", stage);
  process.exitCode = 1;
} finally {
  await db.$client.end();
}
