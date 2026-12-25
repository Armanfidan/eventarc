import { useMutation, useQuery } from "@tanstack/react-query";
import { ChevronDown, GitBranch, Mail, Plus, Users } from "lucide-react";
import { type FormEvent, useRef, useState } from "react";
import { dismiss, Modal, type ModalHandle } from "./Modal";
import "./team.css";

type Org = { id: string; name: string; permission: string };
export type Session = {
  user: {
    id: string;
    email: string;
    name: string;
    username?: string;
    details?: string;
    photo?: string;
    loginEmail: string;
  };
  organisations: Org[];
};
type Role = { id: string; name: string; description: string; parent: string | null };
type Member = { id: string; name: string; email: string; permission: string; roles: string[] };
type TeamData = {
  members: Member[];
  roles: Role[];
  pending: { id: string; email: string; sent: string | null; attempts: number }[];
};
window.addEventListener("hashchange", () => {
  if (location.hash.startsWith("#invite=")) location.reload();
});
const token = location.hash.match(/^#invite=([\w-]+)$/)?.[1];
if (token) {
  sessionStorage.setItem("invite", token);
  history.replaceState(null, "", location.pathname);
}
const invite = sessionStorage.getItem("invite");
export async function request(
  path: string,
  org = "",
  data?: unknown,
  method = data ? "POST" : "GET",
) {
  const response = await fetch(`/api/v1/${path}`, {
    method,
    headers: { "x-organisation": org, ...(data ? { "Content-Type": "application/json" } : {}) },
    body: JSON.stringify(data),
  });
  if (response.status === 401 && path === "me") return null;
  const value = await response.json();
  if (!response.ok) throw Error(value.message);
  return value;
}
export function logout() {
  return request("logout", "", {}).then(() => {
    new BroadcastChannel("account").postMessage("logout");
    location.assign("/");
  });
}
export function Welcome({ session }: { session: Session | null }) {
  const create = useMutation({
    mutationFn: (name: string) =>
      invite
        ? request("invitations/accept", "", { token: invite })
        : request("organisations", "", { name }),
    onSuccess: ({ id }) => {
      sessionStorage.removeItem("invite");
      location.assign(`/${id}/team`);
    },
  });
  return (
    <main className="welcome">
      <div className="brand">
        <span>eventArc</span>
      </div>
      <h1>{invite ? "Team invitation" : session ? "Create organisation" : "Welcome back"}</h1>
      {!session ? (
        <>
          <p>Sign in to {invite ? "accept your invitation" : "manage your events"}.</p>
          <a className="primary" href="/api/v1/auth/login">
            Sign in
          </a>
          <small>Local workspace · Try alex with password local-demo-only</small>
        </>
      ) : (
        <>
          <p>Signed in as {session.user.email}</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate(String(new FormData(e.currentTarget).get("name")));
            }}
          >
            {!invite && (
              <label>
                Organisation name
                <input required name="name" maxLength={80} />
              </label>
            )}
            <button type="submit" disabled={create.isPending} className="primary">
              {invite ? "Accept invitation" : "Create organisation"}
            </button>
          </form>
          {create.error && <p role="alert">{create.error.message}</p>}
          <button
            type="button"
            onClick={() => {
              sessionStorage.removeItem("invite");
              location.assign("/");
            }}
          >
            Cancel
          </button>{" "}
          ·{" "}
          <button type="button" onClick={logout}>
            Sign out
          </button>
        </>
      )}
    </main>
  );
}
export function needsWelcome() {
  return Boolean(invite) || location.pathname === "/new";
}
type Editor =
  { type: "role"; role?: Role } | { type: "member"; member: Member } | { type: "invite" };
function RoleDescription({ role }: { role: Role }) {
  const [open, setOpen] = useState(false);
  const id = `role-description-${role.id}`;
  return (
    <>
      <button
        type="button"
        className="descriptionToggle"
        aria-label={`Description for ${role.name}`}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((previous) => !previous)}
      >
        <ChevronDown size={14} className="roleChevron" />
        Description
      </button>
      <div className="roleDetails" id={id} inert={!open}>
        <div>
          <p className="roleDescription">{role.description}</p>
        </div>
      </div>
    </>
  );
}

export function Team({ org }: { org: Org }) {
  const [editor, edit] = useState<Editor | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const key = ["team", org.id, org.permission];
  const query = useQuery<TeamData>({
    queryKey: key,
    queryFn: () => request("team", org.id),
    refetchInterval: 5000,
    retry: false,
  });
  const modal = useRef<ModalHandle>(null);
  const save = useMutation({
    mutationFn: ({ path, data }: { path: string; data: unknown }) =>
      request(`team/${path}`, org.id, data),
    onSuccess: async () => {
      await query.refetch();
      modal.current?.finish(() => edit(null));
    },
  });
  const manage = org.permission !== "member";
  const owner = org.permission === "owner";
  if (query.isError) return <p role="alert">Team unavailable. Refresh to check your access.</p>;
  if (!query.data) return <p>Loading team…</p>;
  const { roles, members, pending } = query.data;
  function tree(parent: string | null): React.ReactNode {
    const children = roles.filter((r) => r.parent === parent);
    return children.length ? (
      <ul>
        {children.map((r) => {
          const people = members.filter((m) => m.roles.includes(r.id));
          const open = !collapsed.has(r.id);
          return (
            <li key={r.id}>
              <div className="roleHeading">
                <button
                  type="button"
                  className="roleToggle"
                  aria-expanded={open}
                  aria-controls={`role-${r.id}`}
                  onClick={() =>
                    setCollapsed((previous) => {
                      const next = new Set(previous);
                      if (next.has(r.id)) next.delete(r.id);
                      else next.add(r.id);
                      return next;
                    })
                  }
                >
                  <ChevronDown size={16} className="roleChevron" />
                  <GitBranch size={17} />
                  <strong>{r.name}</strong>
                </button>
                {manage && (
                  <button
                    type="button"
                    aria-label={`Edit ${r.name}`}
                    onClick={() => edit({ type: "role", role: r })}
                  >
                    Edit
                  </button>
                )}
              </div>
              <div className="roleDetails" id={`role-${r.id}`} inert={!open}>
                <div>
                  {people.length ? (
                    <small>{people.map((m) => m.name).join(", ")}</small>
                  ) : (
                    <small className="vacant">Unstaffed</small>
                  )}
                  {r.description && <RoleDescription role={r} />}
                  {tree(r.id)}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    ) : null;
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const assigned = form.getAll("roles");
    if (editor?.type === "role")
      save.mutate({
        path: "roles",
        data: {
          name: form.get("name"),
          description: form.get("description"),
          id: editor.role?.id ?? null,
          parent: form.get("parent") || null,
        },
      });
    if (editor?.type === "invite")
      save.mutate({ path: "invitations", data: { email: form.get("email"), roles: assigned } });
    if (editor?.type === "member")
      save.mutate({
        path: "members",
        data: {
          actor: editor.member.id,
          permission: form.get("permission") ?? editor.member.permission,
          roles: assigned,
        },
      });
  }
  function closeEditor() {
    edit(null);
    save.reset();
  }
  return (
    <section className="team">
      <div className="heading">
        <h1>Team</h1>
        {manage && (
          <button type="button" className="primary" onClick={() => edit({ type: "invite" })}>
            <Mail />
            Invite member
          </button>
        )}
      </div>
      <p className="subtitle">
        {org.name} · {org.permission}
      </p>
      <div className="columns">
        <article>
          <div className="heading">
            <h2>Role hierarchy</h2>
            {manage && (
              <button type="button" onClick={() => edit({ type: "role" })}>
                <Plus />
                Add role
              </button>
            )}
          </div>
          {tree(null) ?? <p>Create roles to organise responsibilities.</p>}
        </article>
        <article>
          <h2>Members · {members.length}</h2>
          {members.map((m) => (
            <div className="person" key={m.id}>
              <Users />
              <div>
                <strong>{m.name}</strong> · {m.permission}
                <small>{m.email}</small>
              </div>
              {(owner || (manage && m.permission === "member")) && (
                <button
                  type="button"
                  aria-label={`Manage ${m.name}`}
                  onClick={() => edit({ type: "member", member: m })}
                >
                  Manage
                </button>
              )}
            </div>
          ))}
          {pending.length > 0 && <h3>Pending invitations</h3>}
          {pending.map((i) => (
            <div className="person" key={i.id}>
              <Mail />
              {i.email}
              <small>{i.sent ? "Sent" : i.attempts >= 6 ? "Failed" : "Queued"}</small>
            </div>
          ))}
        </article>
      </div>
      {owner && (
        <button
          type="button"
          className="danger"
          onClick={async () => {
            if (
              prompt("Delete all events and team data? Type the organisation name to confirm.") ===
              org.name
            ) {
              await request("team", org.id, undefined, "DELETE");
              location.assign("/");
            }
          }}
        >
          Delete organisation
        </button>
      )}
      {editor && (
        <Modal aria-label="Team editor" ref={modal} onDismiss={closeEditor}>
          <form onSubmit={submit}>
            {editor.type === "role" ? (
              <>
                <h2>{editor.role ? "Edit role" : "Add role"}</h2>
                <label>
                  Role name
                  <input name="name" required maxLength={80} defaultValue={editor.role?.name} />
                </label>
                <label>
                  Description
                  <textarea
                    name="description"
                    rows={4}
                    maxLength={4000}
                    defaultValue={editor.role?.description ?? ""}
                    placeholder="What is this role responsible for?"
                  />
                </label>
                <label>
                  Reports to
                  <select name="parent" defaultValue={editor.role?.parent ?? ""}>
                    <option value="">Top level</option>
                    {roles
                      .filter((r) => r.id !== editor.role?.id)
                      .map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                  </select>
                </label>
              </>
            ) : (
              <>
                {editor.type === "invite" ? (
                  <>
                    <h2>Invite member</h2>
                    <label>
                      Email address
                      <input required type="email" name="email" />
                    </label>
                    <p>Local invitations go to Mailpit and expire in 48 hours.</p>
                  </>
                ) : (
                  <>
                    <h2>{editor.member.name}</h2>
                    {editor.member.permission !== "owner" && (
                      <label>
                        Access
                        <select name="permission" defaultValue={editor.member.permission}>
                          <option value="member">Member</option>
                          {owner && <option value="admin">Admin</option>}
                          <option value="remove">Remove from organisation</option>
                        </select>
                      </label>
                    )}
                  </>
                )}
                <h3>Roles</h3>
                {roles.map((r) => (
                  <label className="choice" key={r.id}>
                    <input
                      type="checkbox"
                      name="roles"
                      value={r.id}
                      defaultChecked={
                        editor.type === "member" && editor.member.roles.includes(r.id)
                      }
                    />
                    {r.name}
                  </label>
                ))}
              </>
            )}
            {save.error && <p role="alert">{save.error.message}</p>}
            <button type="submit" className="primary" disabled={save.isPending}>
              {editor.type === "invite" ? "Send invitation" : "Save"}
            </button>
            <button type="button" onClick={dismiss}>
              Cancel
            </button>
          </form>
        </Modal>
      )}
    </section>
  );
}
