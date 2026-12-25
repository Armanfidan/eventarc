import createClient from "openapi-fetch";
import type { paths } from "../../../packages/contracts/api";
const api = createClient<paths>();
const header = (org: string) => ({ "x-organisation": org });
export const collection = "/api/v1/events";
export type Brief = paths[typeof collection]["post"]["requestBody"]["content"]["application/json"];
export async function fetchEvents(org: string) {
  const { data, error } = await api.GET(collection, { params: { header: header(org) } });
  if (error) throw Error(error.message);
  return data;
}
export type Show = Awaited<ReturnType<typeof fetchEvents>>[number];
export async function create(brief: Brief) {
  const { data, error } = await api.POST(collection, {
    params: { header: header(brief.organisation) },
    body: brief,
  });
  if (error) throw Error(error.message);
  return data.id;
}
export async function toggle(org: string, task: Show["tasks"][number]) {
  const { error } = await api.PATCH("/api/v1/tasks/{id}", {
    params: { header: header(org), path: { id: task.id } },
    body: { done: !task.done },
  });
  if (error) throw Error(error.message);
}
export async function activate(org: string, id: string) {
  const { error } = await api.POST("/api/v1/events/{id}/publish", {
    params: { header: header(org), path: { id } },
    body: {},
  });
  if (error) throw Error(error.message);
}
