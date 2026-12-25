import { createTransport } from "nodemailer";
import { secretSetting } from "../../../packages/db/src/settings";

export function hostedMail(env: NodeJS.ProcessEnv) {
  const raw = secretSetting("SMTP_URL", env);
  const from = env.MAIL_FROM?.trim();
  if (!raw || !from || !/^[^\s@,;<>]+@[^\s@,;<>]+$/.test(from))
    throw Error("Provide SMTP_URL and a single MAIL_FROM address");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw Error("Invalid SMTP_URL");
  }
  if (
    !["smtp:", "smtps:"].includes(url.protocol) ||
    !url.hostname ||
    !url.username ||
    !url.password ||
    url.search ||
    url.hash ||
    (url.pathname && url.pathname !== "/")
  )
    throw Error("Invalid SMTP_URL");
  const secure = url.protocol === "smtps:";
  return {
    from,
    options: {
      host: url.hostname,
      port: Number(url.port || (secure ? 465 : 587)),
      secure,
      requireTLS: !secure,
      auth: { user: decodeURIComponent(url.username), pass: decodeURIComponent(url.password) },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 20000,
      disableFileAccess: true,
      disableUrlAccess: true,
    },
  };
}
export function transport(hosted: boolean) {
  const { from, options } = hosted
    ? hostedMail(process.env)
    : {
        from: "eventArc <team@eventarc.test>",
        options: {
          host: "127.0.0.1",
          port: 51025,
          ignoreTLS: true,
          connectionTimeout: 3000,
          socketTimeout: 5000,
        },
      };
  return { from, smtp: createTransport(options) };
}
