import type { Subtask } from "../../../packages/workflow/src/plan";

export const subtaskList = {
  type: "array",
  maxItems: 100,
  items: {
    type: "object",
    required: ["title", "done"],
    additionalProperties: false,
    properties: {
      title: { type: "string", pattern: "\\S", maxLength: 200 },
      done: { type: "boolean" },
    },
  },
};

export function freshSubtasks(items?: Subtask[]) {
  return items?.map(({ title }) => ({ title: title.trim(), done: false }));
}
