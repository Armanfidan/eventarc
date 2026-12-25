import type { APIRequestContext } from "@playwright/test";

type Message = { ID: string; Subject: string };
async function messages(request: APIRequestContext): Promise<Message[]> {
  return (await (await request.get("http://127.0.0.1:58025/api/v1/messages")).json()).messages;
}

// Mailpit persists across runs. Identify new deliveries without adding IDs to names.
export async function watchMail(request: APIRequestContext, subject: string) {
  const existing = new Set((await messages(request)).map((m) => m.ID));
  return async () =>
    (await messages(request)).filter((m) => !existing.has(m.ID) && m.Subject === subject);
}
