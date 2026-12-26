import { isHosted } from "../../../packages/db/src/settings";

export function configuration(env: NodeJS.ProcessEnv) {
  const port = Number(env.API_PORT ?? 3100);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("Invalid API_PORT");
  const hosted = isHosted(env);
  function setting(name: string, fallback: string) {
    const value = env[name]?.trim();
    if (!value && hosted) throw Error(`Missing ${name}`);
    return value || fallback;
  }
  function address(name: string, fallback: string) {
    const url = new URL(setting(name, fallback));
    const local = !hosted && ["localhost", "127.0.0.1"].includes(url.hostname);
    if (
      (url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw Error(`Invalid ${name}`);
    return url;
  }
  const web = address("WEB_ORIGIN", `http://127.0.0.1:${port === 3101 ? 5174 : 5173}`);
  if (web.pathname !== "/") throw Error("WEB_ORIGIN must be an origin");
  const auth0 = hosted && !env.OIDC_ISSUER && !env.OIDC_CLIENT_ID && !!env.AUTH0_DOMAIN;
  const custom = env.AUTH0_CUSTOM_DOMAIN?.trim();
  if (custom && (!auth0 || custom !== `auth.${web.hostname}`))
    throw Error("Invalid AUTH0_CUSTOM_DOMAIN");
  let identityIssuer: string | undefined;
  if (auth0) {
    const domain = setting("AUTH0_DOMAIN", "");
    if (!/^[a-z0-9.-]+\.auth0\.com$/i.test(domain)) throw Error("Invalid AUTH0_DOMAIN");
    // Keep the tenant's identity namespace stable when Universal Login moves.
    if (custom) identityIssuer = new URL(`https://${domain}/`).href;
    env = {
      ...env,
      OIDC_ISSUER: `https://${custom || domain}/`,
      OIDC_CLIENT_ID: setting("AUTH0_CLIENT_ID", ""),
    };
  }
  const issuer = address("OIDC_ISSUER", "http://127.0.0.1:58080/realms/eventarc");
  const hosts = new Set([web.hostname, ...(hosted ? [] : ["localhost", "127.0.0.1"])]);
  if (hosted && [web, issuer].some((u) => ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)))
    throw Error("Hosted URLs cannot be loopback");
  if (env.API_HOSTNAME) hosts.add(env.API_HOSTNAME);
  return {
    port,
    proxy: env.TRUSTED_PROXY || (false as const),
    host: env.API_BIND ?? "127.0.0.1",
    hosts,
    origin: web.origin,
    issuer,
    identityIssuer,
    clientSecret: auth0 ? setting("AUTH0_CLIENT_SECRET", "") : undefined,
    client: setting("OIDC_CLIENT_ID", "eventarc-local"),
    secure: web.protocol === "https:",
    session: web.protocol === "https:" ? "eventarc_session" : `session${web.port}`,
    hosted,
  };
}
export const runtime = configuration(process.env);
