import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronsUpDown, LogOut, Settings, UserRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { PhotoInput, photoSrc } from "./Cover";
import { logout, request, type Session } from "./Team";

type User = Session["user"];
const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .map((n) => n[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

export function ProfileMenu({ user, base }: { user: User; base: string }) {
  const [open, toggle] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const location = useLocation();
  useEffect(() => {
    if (!open) return;
    function outside(e: Event) {
      if (!box.current?.contains(e.target as Node)) toggle(false);
    }
    function handleEscape(e: KeyboardEvent) {
      if (e.key === "Escape") {
        toggle(false);
        trigger.current?.focus();
      }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [open]);
  return (
    <div className="accountMenu" ref={box}>
      <button
        className="accountTrigger"
        ref={trigger}
        aria-expanded={open}
        type="button"
        aria-label={`Account menu, ${user.name}`}
        onClick={() => toggle(!open)}
      >
        <span className="avatar">
          {user.photo ? <img alt="" src={photoSrc(user.photo)} /> : initials(user.name)}
        </span>
        <span className="railLabel">
          {user.name}
          <small>@{user.username ?? user.loginEmail.split("@")[0]}</small>
        </span>
        <ChevronsUpDown />
      </button>
      {open && (
        <div className="accountOptions" key={location.pathname}>
          <NavLink to={`${base}/settings`} onClick={() => toggle(false)}>
            <Settings />
            Settings
          </NavLink>
          <NavLink to={`${base}/profile`} onClick={() => toggle(false)}>
            <UserRound />
            Profile
          </NavLink>
          <button type="button" onClick={logout}>
            <LogOut />
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
export function Profile({ user }: { user: User }) {
  const client = useQueryClient();
  const [photo, change] = useState<string | undefined>();
  const save = useMutation({
    mutationFn: (data: unknown) => request("profile", "", data),
    onSuccess: async () => {
      await client.invalidateQueries();
      change(undefined);
    },
  });
  return (
    <section className="profilePage">
      <h1>Profile</h1>
      <form
        onChange={() => save.reset()}
        onSubmit={(e) => {
          e.preventDefault();
          const data = Object.fromEntries(new FormData(e.currentTarget));
          save.mutate({ ...data, photo });
        }}
      >
        <PhotoInput
          title="Profile picture"
          value={photo ?? user.photo ?? ""}
          avatar
          initials={initials(user.name)}
          change={(data) => {
            change(data);
            save.reset();
          }}
        />
        <label>
          Display name
          <input name="name" required maxLength={100} defaultValue={user.name} />
        </label>
        <label>
          Username
          <input
            name="username"
            required
            maxLength={50}
            pattern={"[A-Za-z0-9_.\\-]+"}
            defaultValue={user.username ?? user.loginEmail.split("@")[0]}
          />
        </label>
        <label>
          Contact email
          <input type="email" name="email" required maxLength={254} defaultValue={user.email} />
        </label>
        <p className="subtitle">
          Sign-in and notifications use your verified email, {user.loginEmail}.
        </p>
        <label>
          Details
          <textarea name="details" rows={4} maxLength={2000} defaultValue={user.details} />
        </label>
        {save.isError && <p role="alert">{save.error.message}</p>}
        <div className="saveProfile">
          <button type="submit" className="primary" disabled={save.isPending}>
            Save changes
          </button>
          {save.isSuccess && <span role="status">Profile saved</span>}
        </div>
      </form>
    </section>
  );
}
