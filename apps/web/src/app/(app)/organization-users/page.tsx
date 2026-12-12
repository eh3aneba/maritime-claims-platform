"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useLocale } from "@/components/locale-provider";
import { ApiError, getCurrentUser, listOrganizationUsers, deactivateOrganizationUser } from "@/lib/api";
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
  const lock = useRef(true);

  async function readPage(start: number) {
    setItems([]);
    setLoaded(false);
    setNext(null);
    const identity = await getCurrentUser();
    setMe(identity);
    if (identity.role !== "admin") throw new ApiError(403, "Forbidden");
    const result = await listOrganizationUsers(start);
    if (result.items.some(row => row.organization_id !== identity.organization_id)) throw new Error("Scope mismatch");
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
    {receipt !== null && <p role="status" className="panel p-4">{tr("Local sessions revoked:", "نشست‌های محلی لغوشده:")} <span dir="ltr">{receipt}</span>. {tr("External identity and integrations were not revoked.", "هویت و اتصال‌های خارجی لغو نشده‌اند.")}</p>}
    {loaded && <section className="panel overflow-x-auto">
      <table className="data-table">
        <caption className="p-3 text-start font-semibold">{tr("Membership directory", "فهرست اعضا")}</caption>
        <thead><tr><th>{tr("Name", "نام")}</th><th>{tr("Email", "ایمیل")}</th><th>{tr("Role", "نقش")}</th><th>{tr("Status", "وضعیت")}</th><th>{tr("Action", "اقدام")}</th></tr></thead>
        <tbody>{items.map(row => <tr key={row.id}>
          <td>{row.full_name}</td><td dir="ltr">{row.email}</td><td>{roleLabel(row.role)}</td>
          <td>{row.is_active ? tr("Active", "فعال") : tr("Inactive", "غیرفعال")}</td>
          <td>{row.id !== me?.id && row.role !== "admin" && row.is_active &&
            <button className="secondary-button" disabled={busy} onClick={() => { clearSelection(); setSelected(row); }}>{tr("Deactivate", "غیرفعال‌سازی")}</button>}</td>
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
