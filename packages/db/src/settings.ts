import "dotenv/config";
import { readFileSync } from "node:fs";

export function secretSetting(name: string, env: NodeJS.ProcessEnv = process.env) {
  const file = env[`${name}_FILE`];
  if (file && env[name]) throw Error(`Set only one of ${name} or ${name}_FILE`);
  if (!file) return env[name]?.trim();
  try {
    return readFileSync(file, "utf8").trim();
  } catch {
    throw Error(`Cannot read ${name}_FILE`);
  }
}

export function isHosted(env: NodeJS.ProcessEnv = process.env) {
  if (env.NODE_ENV === "production" && env.EVENTARC_TEST_DATABASE)
    throw Error("Test database forbidden in production");
  return (
    !env.EVENTARC_TEST_DATABASE &&
    (env.NODE_ENV === "production" ||
      !!env.EVENTARC_DATABASE_URL ||
      !!env.EVENTARC_DATABASE_URL_FILE)
  );
}
export function databaseOptions(env: NodeJS.ProcessEnv = process.env) {
  const raw = secretSetting("EVENTARC_DATABASE_URL", env);
  if (!raw) throw Error("Missing EVENTARC_DATABASE_URL");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw Error("Invalid EVENTARC_DATABASE_URL");
  }
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !url.hostname ||
    !url.username ||
    !/^\/[a-zA-Z0-9_-]+$/.test(url.pathname) ||
    /^\/(eventarc_dev|eventarc_test_.*|postgres|template[01])$/.test(url.pathname) ||
    url.hash ||
    (url.search && url.search !== "?sslmode=verify-full")
  )
    throw Error(
      "Use a dedicated PostgreSQL URL without query options other than sslmode=verify-full",
    );
  const ca = secretSetting("DATABASE_CA", env);
  return {
    connectionString: raw.split("?")[0],
    ssl: { rejectUnauthorized: true, ...(ca ? { ca } : {}) },
    connectionTimeoutMillis: 5000,
  };
}
