"use client";

import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { MoreHorizontal } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { OptionSelect } from "./option-select";
import { RecordTable, pageSlice } from "./questionnaire-table";
import { useConfirmDialog } from "./confirm-dialog";

export type AccountUser = {
  id: string;
  name: string;
  email: string;
  role: string;
  status: string;
  pendingEmail: string | null;
  lastLoginAt: string | null;
  createdAt: string;
  assignedCount: number;
  fingerprint?: string;
  invitationDelivery: string | null;
  emailChangeDelivery: string | null;
};

export type AccountEvent = {
  id: string;
  event: string;
  actorLabel: string;
  actorName: string | null;
  targetName: string | null;
  detail: unknown;
  createdAt: string;
};

type Assignment = "keep" | "reassign" | "unassign";

export function UsersScreen({ actorId, users: initialUsers, events: initialEvents }: { actorId: string; users: AccountUser[]; events: AccountEvent[] }) {
  const t = useTranslations("staff");
  const locale = useLocale() === "ar" ? "ar" : "en";
  const { ask, confirm } = useConfirmDialog();
  const [users, setUsers] = useState(initialUsers);
  const [events, setEvents] = useState(initialEvents);
  const [query, setQuery] = useState("");
  const [role, setRole] = useState("all");
  const [status, setStatus] = useState("default");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"invite" | "edit" | "role" | "deactivate" | "archive" | "sessions" | null>(null);
  const [selected, setSelected] = useState<AccountUser | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [nextRole, setNextRole] = useState<"admin" | "staff">("staff");
  const [password, setPassword] = useState("");
  const [assignment, setAssignment] = useState<Assignment>("keep");
  const [reassignTo, setReassignTo] = useState("");
  const [pending, setPending] = useState(false);
  const [eventFilter, setEventFilter] = useState("all");
  const [showAllEvents, setShowAllEvents] = useState(false);

  const eventCategory = (name: string): "invitations" | "profile" | "status" | "security" | "other" => {
    if (name.startsWith("invitation_")) return "invitations";
    if (name === "name_changed" || name.startsWith("email_change_") || name === "role_changed") return "profile";
    if (name === "deactivated" || name === "archived" || name === "reactivated" || name === "restored") return "status";
    if (name.startsWith("password_") || name === "sessions_revoked") return "security";
    return "other";
  };

  const filteredEvents = useMemo(() => {
    if (eventFilter === "all") return events;
    return events.filter((event) => eventCategory(event.event) === eventFilter);
  }, [eventFilter, events]);
  const visibleEvents = showAllEvents ? filteredEvents : filteredEvents.slice(0, 10);

  const filtered = useMemo(() => {
    const text = query.trim().toLowerCase();
    return users.filter((user) => {
      if (role !== "all" && user.role !== role) return false;
      if (status === "default") {
        if (user.status !== "active" && user.status !== "invited") return false;
      } else if (status !== "all" && user.status !== status) {
        return false;
      }
      if (!text) return true;
      return user.name.toLowerCase().includes(text) || user.email.toLowerCase().includes(text);
    });
  }, [query, role, status, users]);
  const rows = pageSlice(filtered, page, pageSize);
  const activeUsers = users.filter((user) => user.status === "active");

  function stamp(value: string) {
    return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dubai" }).format(new Date(value));
  }

  function loginText(person: AccountUser) {
    if (person.lastLoginAt) return stamp(person.lastLoginAt);
    if (person.status === "invited") return t("never");
    return t("notRecorded");
  }

  function roleName(value: string) {
    if (value === "admin") return t("roleAdmin");
    if (value === "staff") return t("roleStaff");
    return value;
  }

  function detailText(detail: unknown, key: string) {
    if (!detail || typeof detail !== "object") return "";
    const value = (detail as Record<string, unknown>)[key];
    return typeof value === "string" ? value : "";
  }

  function activityLine(event: AccountEvent) {
    const actor =
      event.actorLabel === "user" && event.actorName
        ? event.actorName
        : event.actorLabel === "cli"
          ? t("auditCli")
          : event.actorLabel === "system"
            ? t("auditSystem")
            : event.actorLabel === "unauthenticated"
              ? t("auditUnauthenticated")
              : event.targetName ?? "";
    const target = event.targetName ?? actor;
    const from = detailText(event.detail, "from");
    const to = detailText(event.detail, "to");
    if (event.event === "invitation_created") return t("auditInvited", { actor, target });
    if (event.event === "invitation_resent") return t("auditInvitationResent", { actor, target });
    if (event.event === "invitation_resend_confirmed") return t("auditInvitationResendConfirmed", { actor, target });
    if (event.event === "invitation_revoked") return t("auditInvitationRevoked", { actor, target });
    if (event.event === "invitation_completed") return t("auditInvitationCompleted", { target });
    if (event.event === "name_changed") return t("auditNameChanged", { actor, target, from, to });
    if (event.event === "email_change_requested") return t("auditEmailRequested", { actor, target, from, to });
    if (event.event === "email_change_confirmed") return t("auditEmailConfirmed", { target, from, to });
    if (event.event === "role_changed") return t("auditRoleChanged", { actor, target, from: roleName(from), to: roleName(to) });
    if (event.event === "deactivated") return t("auditDeactivated", { actor, target });
    if (event.event === "archived") return t("auditArchived", { actor, target });
    if (event.event === "reactivated") return t("auditReactivated", { actor, target });
    if (event.event === "restored") return t("auditRestored", { actor, target });
    if (event.event === "password_reset_requested") return t("auditResetRequested", { target });
    if (event.event === "password_reset_resend_confirmed") return t("auditResetResendConfirmed", { actor, target });
    if (event.event === "password_reset_completed") return t("auditResetCompleted", { target });
    if (event.event === "password_changed") return t("auditPasswordChanged", { actor });
    if (event.event === "sessions_revoked") return t("auditSessionsRevoked", { actor, target });
    return t("auditRecorded", { actor, target });
  }

  function deliveryText(value: string | null) {
    if (value === "queued") return t("deliveryQueued");
    if (value === "accepted") return t("deliveryAccepted");
    if (value === "bounced") return t("deliveryBounced");
    if (value === "failed") return t("deliveryFailed");
    if (value === "disabled") return t("deliveryDisabled");
    return null;
  }

  async function reload() {
    const response = await fetch("/api/staff/users");
    if (!response.ok) {
      setError(t("usersError"));
      return;
    }
    const body = await response.json();
    setUsers(body.users);
    setSelected((prev) => (prev ? (body.users as AccountUser[]).find((u) => u.id === prev.id) ?? null : null));
    setEvents(body.events);
    setError(null);
  }

  function open(next: typeof dialog, user?: AccountUser) {
    setSelected(user ?? null);
    setName(user?.name ?? "");
    setEmail(user?.email ?? "");
    setNextRole(user?.role === "admin" ? "admin" : "staff");
    setPassword("");
    const hasAssigned = (user?.assignedCount ?? 0) > 0;
    const otherActive = activeUsers.filter((u) => u.id !== user?.id);
    if (next === "archive") {
      setAssignment(hasAssigned && otherActive.length > 0 ? "reassign" : "unassign");
      setReassignTo(hasAssigned && otherActive.length > 0 ? otherActive[0].id : "");
    } else {
      setAssignment("keep");
      setReassignTo("");
    }
    setDialog(next);
    setNotice(null);
  }

  function close() {
    const dirty = dialog === "invite" ? Boolean(name || email) : dialog === "edit" ? name !== selected?.name || email !== selected?.email || Boolean(password) : Boolean(password);
    if (dirty) {
      ask({
        title: t("discard"),
        message: t("closeEdited"),
        confirmLabel: t("discard"),
        cancelLabel: t("cancel"),
        onConfirm: () => setDialog(null),
      });
      return;
    }
    setDialog(null);
  }

  async function post(path: string, body: Record<string, unknown>) {
    setPending(true);
    const response = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...body, locale }),
    });
    setPending(false);
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      const code = payload.error;
      if (code === "dispatch_active" || code === "confirmation_required") {
        const abandon = code === "dispatch_active";
        ask({
          title: t("confirmUncertainSendTitle"),
          message: abandon ? t("confirmDispatchAbandoned") : t("confirmUncertainSend"),
          confirmLabel: abandon ? t("confirmDispatchAbandonedAction") : t("confirmUncertainSendAction"),
          cancelLabel: t("cancel"),
          onConfirm: () => {
            void post(path, { ...body, providerNotAccepted: true, dispatchAbandoned: abandon });
          },
        });
        return false;
      }
      if (code === "conflict" && (dialog === "archive" || body.action === "restore")) {
        setNotice(t("conflictRefreshNotice"));
        await reload();
        return false;
      }
      setNotice(code === "conflict" ? t("inviteConflict") : code === "last_admin" ? t("lastAdmin") : code === "reauth" ? t("reauthFailed") : t("saveFailed"));
      document.getElementById(code === "reauth" ? "user-password" : "user-name")?.focus();
      return false;
    }
    const payload = await response.json();
    const delivery = deliveryText(payload.delivery ?? null);
    setNotice(delivery ? `${t("usersSaved")} ${delivery}` : t("usersSaved"));
    setDialog(null);
    await reload();
    return true;
  }

  function confirmAction(title: string, userId: string, body: Record<string, unknown>) {
    ask({
      title,
      message: title,
      confirmLabel: title,
      cancelLabel: t("cancel"),
      onConfirm: () => { void post(`/api/staff/users/${userId}`, body); },
    });
  }

  async function onInvite(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || !email.trim()) {
      document.getElementById("user-name")?.focus();
      setNotice(t("saveFailed"));
      return;
    }
    await post("/api/staff/users", { name, email, role: nextRole });
  }

  async function onEdit(event: FormEvent) {
    event.preventDefault();
    if (!selected) return;
    if (!name.trim()) {
      document.getElementById("user-name")?.focus();
      return;
    }
    if (name !== selected.name) {
      const saved = await post(`/api/staff/users/${selected.id}`, { action: "name", name });
      if (!saved) return;
    }
    if (email.trim().toLowerCase() !== selected.email) {
      await post(`/api/staff/users/${selected.id}`, { action: "email", email, password });
    }
  }

  function assignmentFields(count: number) {
    if (count <= 0) return null;
    return (
      <div className="grid gap-2 text-sm">
        <p>{t("assignedProjects", { count })}</p>
        {assignment === "keep" ? <p className="text-muted-foreground">{t("assignmentWarning")}</p> : null}
        {(["keep", "reassign", "unassign"] as const).map((item) => (
          <label key={item} className="flex items-center gap-2">
            <input type="radio" name="assignment" checked={assignment === item} onChange={() => setAssignment(item)} />
            {item === "keep" ? t("keepAssignments") : item === "reassign" ? t("reassignProjects") : t("unassignProjects")}
          </label>
        ))}
        {assignment === "reassign" ? (
          <OptionSelect
            label={t("reassignProjects")}
            value={reassignTo || "unassigned"}
            onValueChange={(value) => setReassignTo(value === "unassigned" ? "" : value)}
            options={[{ value: "unassigned", label: t("unassigned") }, ...activeUsers.filter((user) => user.id !== selected?.id).map((user) => ({ value: user.id, label: user.name }))]}
          />
        ) : null}
      </div>
    );
  }

  return (
    <div className="grid gap-6">
      <h1 className="text-xl font-semibold">{t("usersAccess")}</h1>
      <RecordTable
        page={page}
        pageSize={pageSize}
        total={filtered.length}
        onPage={setPage}
        onPageSize={(size) => { setPageSize(size); setPage(1); }}
        filters={
          <>
            <Input className="w-56" value={query} placeholder={t("searchUsers")} aria-label={t("searchUsers")} onChange={(event) => { setQuery(event.target.value); setPage(1); }} />
            <OptionSelect label={t("allRoles")} value={role} onValueChange={(value) => { setRole(value); setPage(1); }} options={[{ value: "all", label: t("allRoles") }, { value: "admin", label: t("roleAdmin") }, { value: "staff", label: t("roleStaff") }]} />
            <OptionSelect
              label={t("allStatuses")}
              value={status}
              onValueChange={(value) => { setStatus(value); setPage(1); }}
              options={[
                { value: "default", label: t("statusActiveInvited") },
                { value: "active", label: t("statusActive") },
                { value: "invited", label: t("statusInvited") },
                { value: "deactivated", label: t("statusDeactivated") },
                { value: "archived", label: t("statusArchived") },
                { value: "all", label: t("allStatuses") },
              ]}
            />
          </>
        }
        action={<Button type="button" onClick={() => open("invite")}>{t("inviteUser")}</Button>}
      >
        <div className="w-full overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="border-b text-muted-foreground">
            <tr>
              {[t("nameColumn"), t("email"), t("role"), t("status"), t("lastLogin"), t("created"), ""].map((heading) => (
                <th key={heading || "actions"} className="px-3 py-2 text-start font-medium">{heading}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td className="px-3 py-6 text-muted-foreground" colSpan={7}>{t("usersEmpty")}</td></tr>
            ) : rows.map((user) => (
              <tr key={user.id} className="border-b last:border-0">
                <td className="px-3 py-2">{user.name}</td>
                <td className="px-3 py-2">
                  <div className="min-w-0 [overflow-wrap:anywhere]" dir="ltr">{user.email}</div>
                  {user.pendingEmail ? <div className="text-xs text-muted-foreground">{t("pendingEmail", { email: user.pendingEmail })} · {deliveryText(user.emailChangeDelivery)}</div> : null}
                  {user.invitationDelivery ? <div className="text-xs text-muted-foreground">{deliveryText(user.invitationDelivery)}</div> : null}
                </td>
                <td className="px-3 py-2">
                  <Badge variant={user.role === "admin" ? "info" : "muted"}>
                    {user.role === "admin" ? t("roleAdmin") : t("roleStaff")}
                  </Badge>
                </td>
                <td className="px-3 py-2">
                  <Badge
                    variant={
                      user.status === "invited"
                        ? "warning"
                        : user.status === "deactivated" || user.status === "archived"
                          ? "muted"
                          : "success"
                    }
                  >
                    {user.status === "invited" ? t("statusInvited") : user.status === "deactivated" ? t("statusDeactivated") : user.status === "archived" ? t("statusArchived") : t("statusActive")}
                  </Badge>
                </td>
                <td className="px-3 py-2 tabular-nums">{loginText(user)}</td>
                <td className="px-3 py-2 tabular-nums">{stamp(user.createdAt)}</td>
                <td className="px-3 py-2">
                  <div className="flex justify-end gap-1">
                    <Button type="button" size="sm" variant="outline" disabled={user.status === "archived"} onClick={() => open("edit", user)}>{t("edit")}</Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button type="button" size="icon-sm" variant="ghost" aria-label={t("rowActions")}><MoreHorizontal /></Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {user.status === "invited" ? <MenuItem onSelect={() => confirmAction(t("resendInvitation"), user.id, { action: "resend" })}>{t("resendInvitation")}</MenuItem> : null}
                        {user.status === "invited" ? <MenuItem onSelect={() => confirmAction(t("revokeInvitation"), user.id, { action: "revoke-invite" })}>{t("revokeInvitation")}</MenuItem> : null}
                        {user.status === "active" ? <MenuItem onSelect={() => confirmAction(t("sendReset"), user.id, { action: "reset" })}>{t("sendReset")}</MenuItem> : null}
                        {user.status === "active" ? <MenuItem onSelect={() => open("role", user)}>{t("changeRole")}</MenuItem> : null}
                        {user.status === "active" ? <MenuItem onSelect={() => open("deactivate", user)}>{t("deactivateUser")}</MenuItem> : null}
                        {user.status === "deactivated" ? <MenuItem onSelect={() => confirmAction(t("reactivateUser"), user.id, { action: "reactivate" })}>{t("reactivateUser")}</MenuItem> : null}
                        {user.status === "deactivated" ? <MenuItem onSelect={() => open("archive", user)}>{t("archiveUser")}</MenuItem> : null}
                        {user.status === "archived" ? <MenuItem onSelect={() => confirmAction(t("restoreUser"), user.id, { action: "restore", expectedFingerprint: user.fingerprint })}>{t("restoreUser")}</MenuItem> : null}
                        {user.status !== "archived" ? <MenuItem onSelect={() => open("sessions", user)}>{t("signOutEverywhere")}</MenuItem> : null}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </RecordTable>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {notice ? <p className="text-sm text-muted-foreground">{notice}</p> : null}
      <section className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">{t("accountAudit")}</h2>
          {events.length > 0 ? (
            <OptionSelect
              label={t("filterEventType")}
              size="sm"
              value={eventFilter}
              onValueChange={(value) => {
                setEventFilter(value);
                setShowAllEvents(false);
              }}
              options={[
                { value: "all", label: t("eventFilterAll") },
                { value: "invitations", label: t("eventFilterInvitations") },
                { value: "profile", label: t("eventFilterProfile") },
                { value: "status", label: t("eventFilterStatus") },
                { value: "security", label: t("eventFilterSecurity") },
              ]}
            />
          ) : null}
        </div>
        {filteredEvents.length === 0 ? (
          <p className="text-sm text-muted-foreground">{events.length === 0 ? t("auditEmpty") : t("auditFilterEmpty")}</p>
        ) : (
          <div className="grid gap-2">
            <ul className="grid gap-2 text-sm">
              {visibleEvents.map((event) => (
                <li
                  key={event.id}
                  className="flex flex-col gap-1 rounded-lg border bg-card px-3 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                >
                  <span className="min-w-0">{activityLine(event)}</span>
                  <time
                    dateTime={event.createdAt}
                    className="shrink-0 text-xs text-muted-foreground tabular-nums"
                  >
                    {stamp(event.createdAt)}
                  </time>
                </li>
              ))}
            </ul>
            {filteredEvents.length > 10 ? (
              <div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowAllEvents((current) => !current)}
                >
                  {showAllEvents
                    ? t("showLess")
                    : t("showMoreEvents", { count: filteredEvents.length - 10 })}
                </Button>
              </div>
            ) : null}
          </div>
        )}
      </section>
      <Dialog open={dialog !== null} onOpenChange={(open) => { if (!open) close(); }}>
        <DialogContent persistent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{dialog === "invite" ? t("inviteUser") : dialog === "edit" ? t("editUser") : dialog === "role" ? t("changeRole") : dialog === "archive" ? t("archiveUser") : dialog === "sessions" ? t("signOutEverywhere") : t("deactivateUser")}</DialogTitle>
          </DialogHeader>
          {dialog === "invite" || dialog === "edit" ? (
            <form id="user-form" onSubmit={dialog === "invite" ? onInvite : onEdit} className="grid gap-3">
              <label className="grid gap-1.5" htmlFor="user-name"><span className="text-sm font-medium">{t("nameColumn")}<span className="text-destructive"> *</span></span><Input id="user-name" value={name} onChange={(event) => setName(event.target.value)} required /></label>
              <label className="grid gap-1.5" htmlFor="user-email"><span className="text-sm font-medium">{t("email")}<span className="text-destructive"> *</span></span><Input id="user-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
              {dialog === "invite" ? (
                <label className="grid gap-1.5">
                  <span className="text-sm font-medium">{t("role")}<span className="text-destructive"> *</span></span>
                  <OptionSelect label={t("role")} value={nextRole} onValueChange={(value) => setNextRole(value === "admin" ? "admin" : "staff")} options={[{ value: "staff", label: t("roleStaff") }, { value: "admin", label: t("roleAdmin") }]} />
                </label>
              ) : null}
              {dialog === "edit" && email.trim().toLowerCase() !== selected?.email ? (
                <label className="grid gap-1.5" htmlFor="user-password"><span className="text-sm font-medium">{t("currentPassword")}<span className="text-destructive"> *</span></span><Input id="user-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
              ) : null}
            </form>
          ) : null}
          {dialog === "sessions" ? (
            <form id="user-form" className="grid gap-3" onSubmit={(event) => {
              event.preventDefault();
              if (!selected) return;
              void post(`/api/staff/users/${selected.id}`, { action: "sessions", password });
            }}>
              <label className="grid gap-1.5" htmlFor="user-password"><span className="text-sm font-medium">{t("currentPassword")}<span className="text-destructive"> *</span></span><Input id="user-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
            </form>
          ) : null}
          {dialog === "role" || dialog === "deactivate" ? (
            <form id="user-form" className="grid gap-3" onSubmit={(event) => {
              event.preventDefault();
              if (!selected) return;
              if (dialog === "role" && selected.id === actorId && nextRole !== "admin") setNotice(t("selfDemotion"));
              void post(`/api/staff/users/${selected.id}`, dialog === "role"
                ? { action: "role", role: nextRole, password, assignmentAction: assignment, reassignTo }
                : { action: "deactivate", password, assignmentAction: assignment, reassignTo });
            }}>
              {dialog === "role" ? <OptionSelect label={t("role")} value={nextRole} onValueChange={(value) => setNextRole(value === "admin" ? "admin" : "staff")} options={[{ value: "staff", label: t("roleStaff") }, { value: "admin", label: t("roleAdmin") }]} /> : null}
              {selected?.id === actorId && nextRole !== "admin" ? <p className="text-sm text-muted-foreground">{t("selfDemotion")}</p> : null}
              {assignmentFields(selected?.assignedCount ?? 0)}
              <label className="grid gap-1.5" htmlFor="user-password"><span className="text-sm font-medium">{t("currentPassword")}<span className="text-destructive"> *</span></span><Input id="user-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
            </form>
          ) : null}
          {dialog === "archive" ? (
            <form
              id="user-form"
              className="grid gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                if (!selected) return;
                const count = selected.assignedCount ?? 0;
                if (count > 0 && assignment === "reassign" && !reassignTo) {
                  setNotice(t("reassignTargetRequired"));
                  return;
                }
                void post(`/api/staff/users/${selected.id}`, {
                  action: "archive",
                  password,
                  assignmentAction: count > 0 ? assignment : "unassign",
                  reassignTo: count > 0 && assignment === "reassign" ? reassignTo : null,
                  expectedFingerprint: selected.fingerprint,
                });
              }}
            >
              <div className="grid gap-2 text-sm">
                <p>{t("assignedProjects", { count: selected?.assignedCount ?? 0 })}</p>
                {(selected?.assignedCount ?? 0) > 0 ? (
                  <>
                    {(["reassign", "unassign"] as const).map((item) => (
                      <label key={item} className="flex items-center gap-2">
                        <input
                          type="radio"
                          name="archive-assignment"
                          checked={assignment === item}
                          onChange={() => setAssignment(item)}
                        />
                        {item === "reassign" ? t("reassignProjects") : t("unassignProjects")}
                      </label>
                    ))}
                    {assignment === "reassign" ? (
                      <OptionSelect
                        label={t("reassignProjects")}
                        value={reassignTo || "unassigned"}
                        onValueChange={(value) => setReassignTo(value === "unassigned" ? "" : value)}
                        options={[
                          { value: "unassigned", label: t("unassigned") },
                          ...activeUsers
                            .filter((user) => user.id !== selected?.id)
                            .map((user) => ({ value: user.id, label: user.name })),
                        ]}
                      />
                    ) : null}
                  </>
                ) : null}
              </div>
              <label className="grid gap-1.5" htmlFor="user-password">
                <span className="text-sm font-medium">
                  {t("currentPassword")}
                  <span className="text-destructive"> *</span>
                </span>
                <Input
                  id="user-password"
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                />
              </label>
            </form>
          ) : null}
          {notice && dialog ? <p className="text-sm text-muted-foreground">{notice}</p> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>{t("cancel")}</Button>
            <Button
              type="submit"
              form="user-form"
              disabled={
                pending ||
                (dialog === "archive" && (selected?.assignedCount ?? 0) > 0 && assignment === "reassign" && !reassignTo)
              }
            >
              {dialog === "invite"
                ? t("inviteUser")
                : dialog === "deactivate"
                  ? t("deactivateUser")
                  : dialog === "archive"
                    ? t("archiveUser")
                    : dialog === "sessions"
                      ? t("signOutEverywhere")
                      : t("saveChanges")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {confirm}
    </div>
  );
}

function MenuItem({ children, onSelect }: { children: ReactNode; onSelect: () => void }) {
  return <DropdownMenuItem onSelect={onSelect}>{children}</DropdownMenuItem>;
}
