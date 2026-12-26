import { resolveIdentity } from "./identity";
import { transaction } from "./team";
import { createHash, randomBytes } from "node:crypto";
import cookie from "@fastify/cookie";
import type { FastifyInstance } from "fastify";
import * as oidc from "openid-client";
import type { Database } from "../../../packages/db/src";
import { runtime } from "./config";
export const { origin, session } = runtime;
export function organisationRoute(route: string) {
  return (
    route === "/api/v1/me/work" || /^\/api\/v1\/(workflow|events|tasks|team)(\/|$)/.test(route)
  );
}
const callback = `${origin}/api/v1/auth/callback`;
export const discoverIdentity = () =>
  oidc.discovery(
    runtime.issuer,
    runtime.client,
    { token_endpoint_auth_method: runtime.clientSecret ? "client_secret_post" : "none" },
    runtime.clientSecret ? oidc.ClientSecretPost(runtime.clientSecret) : oidc.None(),
    runtime.issuer.protocol === "http:" ? { execute: [oidc.allowInsecureRequests] } : {},
  );
export const digest = (value: string) => createHash("sha256").update(value).digest("hex");
export const secret = () => randomBytes(32).toString("base64url");
export function fail(statusCode: number, message: string): never {
  throw Object.assign(new Error(message), { statusCode, publicMessage: message });
}
export type Actor = { id: string; email: string; name: string };
export type ActorContext = {
  actor: Actor;
  org: string;
  permission: string;
};
declare module "fastify" {
  interface FastifyRequest extends ActorContext {}
}
const options = {
  secure: runtime.secure,
  httpOnly: true,
  sameSite: "lax",
  path: "/api/v1",
} as const;

export async function auth(app: FastifyInstance, db: Database) {
  await app.register(cookie);
  const pool = db.$client;
  app.addHook("onRequest", async (req) => {
    const route = req.routeOptions.url;
    if (!route?.startsWith("/api/v1/") || route.startsWith("/api/v1/auth/")) return;
    if (req.method !== "GET" && req.headers.origin !== origin) fail(403, "Invalid origin");
    const {
      rows: [actor],
    } = await pool.query(
      "select u.* from sessions s join users u on u.id=s.actor where hash=$1 and expires>now()",
      [digest(req.cookies[session] ?? "")],
    );
    if (!actor) fail(401, "Sign in again");
    req.actor = actor;
    if (organisationRoute(route)) {
      const org = req.headers["x-organisation"];
      if (typeof org !== "string") fail(403, "Select an organisation");
      const {
        rows: [membership],
      } = await pool.query("select permission from memberships where actor=$1 and org=$2", [
        actor.id,
        org,
      ]);
      if (!membership) fail(403, "Access revoked");
      req.org = org;
      req.permission = membership.permission;
    }
  });
  app.get("/api/v1/auth/login", async (_, res) => {
    const verifier = oidc.randomPKCECodeVerifier();
    const state = oidc.randomState();
    const nonce = oidc.randomNonce();
    const url = oidc.buildAuthorizationUrl(await discoverIdentity(), {
      redirect_uri: callback,
      scope: "openid email profile",
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      code_challenge_method: "S256",
      state,
      nonce,
      prompt: "login",
    });
    res.setCookie("flow", `${state}.${verifier}.${nonce}`, { ...options, maxAge: 300 });
    return res.redirect(url.href);
  });
  app.get("/api/v1/auth/callback", async (req, res) => {
    const [state, verifier, nonce] = req.cookies.flow?.split(".") ?? [];
    if (!state || !verifier || !nonce) fail(400, "Restart sign-in");
    res.clearCookie("flow", options);
    const tokens = await oidc.authorizationCodeGrant(
      await discoverIdentity(),
      new URL(callback + new URL(req.url, origin).search),
      {
        expectedState: state,
        expectedNonce: nonce,
        pkceCodeVerifier: verifier,
        idTokenExpected: true,
      },
    );
    const user = tokens.claims();
    if (
      user?.email_verified !== true ||
      typeof user.email !== "string" ||
      !/^[^\s@,;<>]+@[^\s@,;<>]+$/.test(user.email) ||
      !user.sub
    )
      fail(403, "Verified email required");
    const token = secret();
    const email = user.email.toLowerCase();
    const login = {
      issuer: runtime.identityIssuer ?? user.iss,
      subject: user.sub,
      email,
      name: typeof user.name === "string" ? user.name : email,
    };
    await transaction(db, async (c) => {
      const id = await resolveIdentity(c, login, runtime.hosted);
      await c.query("insert into sessions values($1,$2,now()+interval '8 hours')", [
        digest(token),
        id,
      ]);
    });
    res.setCookie(session, token, { ...options, maxAge: 28800 });
    return res.redirect(`${origin}/`);
  });
  app.post("/api/v1/logout", async (req, res) => {
    await pool.query("delete from sessions where hash=$1", [digest(req.cookies[session] ?? "")]);
    res.clearCookie(session, options);
    return { ok: true };
  });
  app.get("/api/v1/me", async (req) => ({
    user: {
      ...req.actor,
      ...(
        await pool.query(
          "select username,contact email,details,photo_id photo from user_profiles where actor=$1",
          [req.actor.id],
        )
      ).rows[0],
      loginEmail: req.actor.email,
    },
    organisations: (
      await pool.query(
        "select id,name,permission from organisations join memberships on id=org where actor=$1 order by name",
        [req.actor.id],
      )
    ).rows,
  }));
}
export function admin(req: ActorContext) {
  if (req.permission === "member") fail(403, "Administrator required");
}
