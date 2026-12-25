import createClient from "openapi-fetch";
import type { paths } from "../../../packages/contracts/api";
export let api = createClient<paths>();
export function scope(org: string) {
  api = createClient<paths>({ headers: { "x-organisation": org } });
}
export const collection = "/api/v1/demo/events";
export type Brief = paths[typeof collection]["post"]["requestBody"]["content"]["application/json"];
export async function fetchEvents() {
  const { data, error } = await api.GET(collection);
  if (error) throw Error(error.message);
  return data;
}
export type Show = Awaited<ReturnType<typeof fetchEvents>>[number];
export async function create(brief: Brief) {
  const { data, error } = await api.POST(collection, { body: brief });
  if (error) throw Error(error.message);
  return data.id;
}
export async function toggle(task: Show["tasks"][number]) {
  const { error } = await api.PATCH("/api/v1/demo/tasks/{id}", {
    params: { path: { id: task.id } },
    body: { done: !task.done },
  });
  if (error) throw Error(error.message);
}
export async function activate(id: string) {
  const { error } = await api.POST("/api/v1/demo/events/{id}/activate", {
    params: { path: { id } },
    body: {},
  });
  if (error) throw Error(error.message);
}
