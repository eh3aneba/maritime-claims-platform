"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useLocale } from "@/components/locale-provider";
import { ApiError, getCurrentUser, listOrganizationUsers, deactivateOrganizationUser, createOrganizationUser, getOrganizationMfaPolicy } from "@/lib/api";
import type { CurrentUser } from "@/lib/types";

export default function OrganizationUsersPage() {
  const { locale } = useLocale();
  const tr = (en: string, fa: string) => locale === "fa" ? fa : en;
  const [me, setMe] = useState<CurrentUser | null>(null);
  const [items, setItems] = useState<CurrentUser[]>([]);
  const [offset, setOffset] = useState(0);
  const [next, setNext] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<number | null>(null);
  const [selected, setSelected] = useState<CurrentUser | null>(null);
  const [ticket, setTicket] = useState("");
  const [ack, setAck] = useState(false);
  const [receipt, setReceipt] = useState<number | null>(null);
  const [policy, setPolicy] = useState<{ is_enabled: boolean; required_roles: string[] } | null>(null);
  const [created, setCreated] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const lock = useRef(true);

  async function readPage(start: number) {
    setItems([]);
    setLoaded(false);
    setNext(null);
    setPolicy(null);
    const identity = await getCurrentUser();
    setMe(identity);
    if (identity.role !== "admin") throw new ApiError(403, "Forbidden");
    const [result, currentPolicy] = await Promise.all([listOrganizationUsers(start), getOrganizationMfaPolicy()]);
    if (currentPolicy.organization_id !== identity.organization_id ||
        result.items.some(row => row.organization_id !== identity.organization_id)) throw new Error("Scope mismatch");
    setPolicy(currentPolicy);
    setItems(result.items);
    setOffset(start);
    setNext(result.next_offset);
    setLoaded(true);
  }

  function showError(e: unknown) {
    setError(e instanceof ApiError ? e.status : 0);
  }

  function clearSelection() {
    setSelected(null);
    setTicket("");
    setAck(false);
  }

  useEffect(() => {
    void readPage(0).catch(showError).finally(() => { lock.current = false; setBusy(false); });
  }, []);

  async function load(start: number) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    setReceipt(null);
    setCreated(false);
    setCreateOpen(false);
    clearSelection();
    try { await readPage(start); } catch (e) { showError(e); }
    finally { lock.current = false; setBusy(false); }
  }

  async function deactivate() {
    if (lock.current || !loaded || !me || !selected || selected.id === me.id ||
        selected.role === "admin" || !selected.is_active || !ack ||
        !/^[A-Za-z0-9][A-Za-z0-9_-]{5,63}$/.test(ticket)) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    setReceipt(null);
    const target = selected.id;
    const changeRef = ticket;
    clearSelection();
    try {
      const result = await deactivateOrganizationUser(target, changeRef);
      if (result.id !== target || result.is_active !== false) throw new Error("Unexpected response");
      setReceipt(result.sessions_revoked);
      await readPage(offset);
    } catch (e) {
      showError(e);
      // Never retry an uncertain mutation automatically. Clear stale rows.
      setItems([]);
      setLoaded(false);
      setNext(null);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function create(form: HTMLFormElement) {
    if (lock.current || !loaded || me?.role !== "admin" || !createOpen) return;
    const data = new FormData(form);
    const role = data.get("role");
    if (role !== "claims_manager" && role !== "claims_handler") return;
    const full_name = String(data.get("full_name") ?? "").trim();
    const email = String(data.get("email") ?? "").trim();
    const password = String(data.get("password") ?? "");
    if (full_name.length < 2 || !email || password.length < 12 || data.get("approved") !== "on") return;
    lock.current = true;
    setBusy(true);
    setError(null);
    setReceipt(null);
    setCreated(false);
    form.reset();
    setCreateOpen(false);
    clearSelection();
    try {
      const result = await createOrganizationUser({ full_name, email, password, role });
      if (result.organization_id !== me.organization_id || result.role !== role || !result.is_active) {
        throw new Error("Unexpected creation response");
      }
      setCreated(true);
      await readPage(0);
    } catch (e) {
      showError(e);
      setItems([]);
      setLoaded(false);
      setNext(null);
      setPolicy(null);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const roleLabel = (role: CurrentUser["role"]) => role === "admin" ? tr("Admin", "مدیر سامانه") :
    role === "claims_manager" ? tr("Claims Manager", "مدیر خسارت") : tr("Claims Handler", "کارشناس خسارت");

  return <div className="space-y-5">
    <header>
      <h1 className="page-title">{tr("Organization users", "کاربران سازمان")}</h1>
      <p className="page-subtitle">{tr("Same-organization membership only. Admin and verified MFA required.", "فقط اعضای همین سازمان. نقش مدیر سامانه و تأیید MFA الزامی است.")}</p>
    </header>
    {busy && <p role="status">{tr("Working…", "در حال انجام…")}</p>}
    {error !== null && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
      {error === 403 ? tr("Access denied. An authorized admin must verify this session in Account security.", "دسترسی رد شد. مدیر مجاز باید نشست را در بخش امنیت حساب تأیید کند.") :
        tr("Request failed. Reload the directory to check actual state before retrying.", "درخواست ناموفق بود. پیش از تلاش مجدد فهرست را بارگذاری کنید.")}
    </div>}
    <div className="flex flex-wrap gap-2">
      <Link href="/account-security" className="secondary-button">{tr("Account security", "امنیت حساب")}</Link>
      {me?.role === "admin" && <button className="secondary-button" disabled={busy} onClick={() => void load(0)}>{tr("Reload directory", "بارگذاری فهرست")}</button>}
    </div>
    {created && <p role="status" className="panel p-4">{tr("User created. Deliver credentials privately using an approved channel.", "کاربر ایجاد شد. اطلاعات ورود را از مسیر خصوصی و مجاز تحویل دهید.")}</p>}
    {loaded && policy && <section className="panel space-y-2 p-4">
      <h2 className="font-semibold">{tr("Organization MFA policy (read only)", "سیاست MFA سازمان (فقط خواندنی)")}</h2>
      <p>{policy.is_enabled ? tr("Enabled", "فعال") : tr("Disabled", "غیرفعال")}</p>
      {policy.is_enabled && <p>{policy.required_roles.map(role => roleLabel(role as CurrentUser["role"])).join(" / ")}</p>}
      <p className="text-sm text-slate-600">{tr("This policy applies to designated sensitive operations, not every sign-in. The user directory and local user creation and deactivation independently require verified MFA.", "این سیاست برای عملیات حساس تعیین‌شده اعمال می‌شود، نه همه ورودها. فهرست، ایجاد و غیرفعال‌سازی کاربر نیز به‌طور مستقل نیازمند MFA تأییدشده هستند.")}</p>
    </section>}
    {loaded && !createOpen && <button className="primary-button" disabled={busy} onClick={() => { clearSelection(); setCreated(false); setCreateOpen(true); }}>{tr("Add claims user", "افزودن کاربر خسارت")}</button>}
    {loaded && createOpen && <form className="panel space-y-3 p-5" onSubmit={e => { e.preventDefault(); void create(e.currentTarget); }} autoComplete="off">
      <h2 className="font-semibold">{tr("Create claims user", "ایجاد کاربر خسارت")}</h2>
      <p className="text-sm">{tr("Use a unique strong password and deliver it privately. This form does not send an invitation or force a password change.", "از رمز قوی و منحصربه‌فرد استفاده و آن را خصوصی تحویل دهید. این فرم دعوت‌نامه ارسال نمی‌کند و تغییر رمز را اجباری نمی‌کند.")}</p>
      <label className="block" htmlFor="new-user-name">{tr("Full name", "نام کامل")}</label>
      <input id="new-user-name" name="full_name" className="field" required minLength={2} maxLength={200} />
      <label className="block" htmlFor="new-user-email">{tr("New user email", "ایمیل کاربر جدید")}</label>
      <input id="new-user-email" name="email" className="field" dir="ltr" type="email" required />
      <label className="block" htmlFor="new-user-password">{tr("Initial password", "رمز اولیه")}</label>
      <input id="new-user-password" name="password" className="field" type="password" autoComplete="new-password" required minLength={12} maxLength={256} />
      <label className="block" htmlFor="new-user-role">{tr("Claims role", "نقش خسارت")}</label>
      <select id="new-user-role" name="role" className="field" defaultValue="claims_handler">
        <option value="claims_handler">{tr("Claims Handler", "کارشناس خسارت")}</option>
        <option value="claims_manager">{tr("Claims Manager", "مدیر خسارت")}</option>
      </select>
      <label className="flex gap-2 items-center"><input type="checkbox" name="approved" required />{tr("I confirm this authorized new membership", "عضویت جدید مجاز را تأیید می‌کنم")}</label>
      <div className="flex gap-2">
        <button className="primary-button" disabled={busy}>{tr("Create user", "ایجاد کاربر")}</button>
        <button type="button" className="secondary-button" onClick={() => setCreateOpen(false)}>{tr("Cancel", "لغو")}</button>
      </div>
    </form>}
    {receipt !== null && <p role="status" className="panel p-4">{tr("Local sessions revoked:", "نشست‌های محلی لغوشده:")} <span dir="ltr">{receipt}</span>. {tr("External identity and integrations were not revoked.", "هویت و اتصال‌های خارجی لغو نشده‌اند.")}</p>}
    {loaded && <section className="panel overflow-x-auto">
      <table className="data-table">
        <caption className="p-3 text-start font-semibold">{tr("Membership directory", "فهرست اعضا")}</caption>
        <thead><tr><th>{tr("Name", "نام")}</th><th>{tr("Email", "ایمیل")}</th><th>{tr("Role", "نقش")}</th><th>{tr("Status", "وضعیت")}</th><th>{tr("Action", "اقدام")}</th></tr></thead>
        <tbody>{items.map(row => <tr key={row.id}>
          <td>{row.full_name}</td><td dir="ltr">{row.email}</td><td>{roleLabel(row.role)}</td>
          <td>{row.is_active ? tr("Active", "فعال") : tr("Inactive", "غیرفعال")}</td>
          <td>{row.id !== me?.id && row.role !== "admin" && row.is_active &&
            <button className="secondary-button" disabled={busy || createOpen} onClick={() => { clearSelection(); setSelected(row); }}>{tr("Deactivate", "غیرفعال‌سازی")}</button>}</td>
        </tr>)}</tbody>
      </table>
      <div className="flex gap-2 p-4">
        <button className="secondary-button" disabled={busy || offset === 0} onClick={() => void load(Math.max(0, offset - 50))}>{tr("Previous", "قبلی")}</button>
        <button className="secondary-button" disabled={busy || next === null} onClick={() => { if (next !== null) void load(next); }}>{tr("Next", "بعدی")}</button>
      </div>
    </section>}
    {selected && loaded && <form className="panel space-y-3 p-5" onSubmit={e => { e.preventDefault(); void deactivate(); }}>
      <h2 className="text-lg font-semibold">{tr("Confirm user deactivation", "تأیید غیرفعال‌سازی کاربر")}</h2>
      <p dir="ltr">{selected.email}</p>
      <p>{tr("Only local membership and sessions are revoked. Evidence is retained. External identities and integrations require separate offboarding.", "فقط عضویت و نشست‌های محلی لغو می‌شوند. مدارک حفظ می‌شوند. هویت و اتصال‌های خارجی نیازمند اقدام جداگانه‌اند.")}</p>
      <label className="block" htmlFor="change-ref">{tr("Approved change ticket reference (no secrets)", "مرجع مجوز تغییر (بدون اطلاعات محرمانه)")}</label>
      <input id="change-ref" className="field" dir="ltr" maxLength={64} value={ticket} onChange={e => setTicket(e.target.value)} />
      <label className="flex items-center gap-2"><input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)} />{tr("I confirm the authorized local offboarding", "غیرفعال‌سازی محلی مجاز را تأیید می‌کنم")}</label>
      <div className="flex gap-2">
        <button className="primary-button" disabled={busy || !ack || !/^[A-Za-z0-9][A-Za-z0-9_-]{5,63}$/.test(ticket)}>{tr("Confirm deactivation", "تأیید غیرفعال‌سازی")}</button>
        <button type="button" className="secondary-button" onClick={clearSelection}>{tr("Cancel", "لغو")}</button>
      </div>
    </form>}
  </div>;
}
