import type { Step } from "./plan";

export type Entry = { id: string; name: string };
export type Member = Entry & { roles: string[] };
export type Owner = (assignment: Pick<Step, "role" | "extraRoles" | "members">) => {
  owner: string;
  assignees: Entry[];
};

export function assignmentLabels(roles: Entry[], members: Member[]): Owner {
  const people = new Map(members.map((person) => [person.id, person]));
  const solo = new Map<string, Member | null>();
  for (const person of members)
    for (const role of person.roles) solo.set(role, solo.has(role) ? null : person);

  const labels = new Map(roles.map((role) => [role.id, solo.get(role.id) ?? role]));
  return ({ role, extraRoles = [], members = [] }) => {
    // A direct assignment and a solo role can resolve to the same person.
    const names = new Map<string, string>();
    for (const id of [role, ...extraRoles]) {
      if (!id) continue;
      const label = labels.get(id);
      names.set(label?.id ?? id, label?.name ?? "Role");
    }
    for (const id of members) names.set(id, people.get(id)?.name ?? "Former member");
    return {
      owner: [...names.values()].join(", ") || "Unassigned",
      assignees: Array.from(names, ([id, name]) => ({ id, name })),
    };
  };
}
