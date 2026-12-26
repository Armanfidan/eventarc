import { expect, test } from "vitest";
import sharp from "sharp";
import { databaseOptions, secretSetting, isHosted } from "../../../packages/db/src/settings";
import { hostedMail } from "../../worker/src/transport";
import { jpeg } from "./profile";
import { connect } from "../../../packages/db/src";
import { configuration, runtime } from "./config";
import { buildApp } from "./app";

test("hosted connections cannot fall back to the pilot or downgrade transport", () => {
  expect(() => isHosted({ NODE_ENV: "production", EVENTARC_TEST_DATABASE: "test" })).toThrow();
  expect(() => secretSetting("KEY", { KEY: "value", KEY_FILE: "path" })).toThrow();
  expect(() =>
    databaseOptions({ EVENTARC_DATABASE_URL: "postgres://db@localhost/eventarc_dev" }),
  ).toThrow();
  const url = "postgres://user:secret@db.example.org/arc";
  expect(() => databaseOptions({ EVENTARC_DATABASE_URL: `${url}?sslmode=disable` })).toThrow();
  expect(databaseOptions({ EVENTARC_DATABASE_URL: url }).ssl.rejectUnauthorized).toBe(true);
  const mail = { SMTP_URL: "smtp://user:secret@mail.example.org", MAIL_FROM: "team@example.org" };
  expect(hostedMail(mail).options.requireTLS).toBe(true);
  expect(
    hostedMail({ ...mail, SMTP_URL: "smtps://user:secret@mail.example.org" }).options.secure,
  ).toBe(true);
  expect(() => hostedMail({ ...mail, SMTP_URL: `${mail.SMTP_URL}?ignoreTLS=true` })).toThrow();
  expect(() =>
    hostedMail({ ...mail, MAIL_FROM: "person@example.org,other@example.org" }),
  ).toThrow();
});

test("decode JPEGs, strip metadata, and reject forged markers", async () => {
  const input = await sharp({
    create: { width: 600, height: 120, channels: 3, background: "blue" },
  })
    .jpeg()
    .withMetadata()
    .toBuffer();
  const photo = (b: Buffer) => jpeg(`data:image/jpeg;base64,${b.toString("base64")}`, 150000);
  const saved = await sharp(await photo(input)).metadata();
  expect(saved.width).toBe(512);
  expect(saved.exif).toBeUndefined();
  const fake = Buffer.alloc(50);
  fake.writeUInt16BE(0xffd8);
  fake.writeUInt16BE(0xffd9, 48);
  await expect(photo(fake)).rejects.toMatchObject({ statusCode: 400 });
});

test("hosted API rate limits anonymous requests and keeps health available", async () => {
  const db = connect();
  const hosted = runtime.hosted;
  runtime.hosted = true;
  try {
    const app = await buildApp(db);
    try {
      const first = await app.inject({ url: "/api/v1/me" });
      expect(first.statusCode).toBe(401);
      expect(first.headers["strict-transport-security"]).toBeTruthy();
      for (let i = 1; i < 300; i++) await app.inject({ url: "/api/v1/me" });
      expect((await app.inject({ url: "/api/v1/me" })).statusCode).toBe(429);
      expect((await app.inject({ url: "/health" })).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  } finally {
    runtime.hosted = hosted;
    await db.$client.end();
  }
});

test("Auth0 credentials stay scoped to the integrated tenant", () => {
  const env = {
    NODE_ENV: "production",
    WEB_ORIGIN: "https://eventarc.vercel.app",
    AUTH0_DOMAIN: "example.us.auth0.com",
    AUTH0_CLIENT_ID: "client",
    AUTH0_CLIENT_SECRET: "secret",
  };
  expect(configuration(env).issuer.href).toBe("https://example.us.auth0.com/");
  const branded = {
    ...env,
    WEB_ORIGIN: "https://eventarc.app",
    AUTH0_CUSTOM_DOMAIN: "auth.eventarc.app",
  };
  expect(configuration(branded).issuer.href).toBe("https://auth.eventarc.app/");
  expect(configuration(branded).identityIssuer).toBe(configuration(env).issuer.href);
  expect(() => configuration({ ...branded, AUTH0_CUSTOM_DOMAIN: "other.example.org" })).toThrow();
  expect(() => configuration({ ...branded, OIDC_ISSUER: "https://other.example.org" })).toThrow();
  expect(configuration(env).clientSecret).toBe("secret");
  expect(() => configuration({ ...env, AUTH0_DOMAIN: "example.org" })).toThrow();
  expect(
    configuration({ ...env, OIDC_ISSUER: "https://other.example.org", OIDC_CLIENT_ID: "other" })
      .clientSecret,
  ).toBeUndefined();
});
