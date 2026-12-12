"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale } from "@/components/locale-provider";
import {
  ApiError, getAccountSecuritySession, getAccountTotpFactor, enrollAccountTotp,
  confirmAccountTotp, verifyAccountTotp, regenerateAccountRecoveryCodes,
  verifyAccountRecoveryCode, revokeAccountTotp,
  type AccountSecuritySession, type AccountTotpFactor,
} from "@/lib/api";

export default function AccountSecurityPage() {
  const { locale } = useLocale();
  const tr = (en: string, fa: string) => locale === "fa" ? fa : en;
  const [session, setSession] = useState<AccountSecuritySession | null>(null);
  const [factor, setFactor] = useState<AccountTotpFactor | null>(null);
  const [seed, setSeed] = useState<{ id: string; secret: string } | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState("");
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<number | null>(null);
  const locked = useRef(true);

  async function refresh() {
    const [s, f] = await Promise.all([getAccountSecuritySession(), getAccountTotpFactor()]);
    setSession(s);
    setFactor(f);
    setSeed((old) => old && f?.id === old.id && !f.confirmed_at ? old : null);
    setLoaded(true);
  }

  function safeError(e: unknown) {
    setError(e instanceof ApiError ? e.status : 0);
  }

  useEffect(() => {
    void refresh().catch(safeError).finally(() => { locked.current = false; setBusy(false); });
    // Do not retain credentials when navigating away or restoring a cached page.
    function hide() { setSeed(null); setCodes([]); setCode(""); setRecovery(""); }
    function restore(event: PageTransitionEvent) { if (event.persisted) window.location.reload(); }
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", restore);
    return () => {
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", restore);
    };
  }, []);

  async function run(action: () => Promise<void>) {
    if (locked.current || !loaded || codes.length) return;
    locked.current = true;
    setBusy(true);
    setError(null);
    setCode("");
    setRecovery("");
    setAck(false);
    try {
      await action();
      await refresh();
    } catch (e) {
      safeError(e);
      // Read back authoritative state after an uncertain mutation. Never retry a mutation.
      try { await refresh(); } catch { setLoaded(false); setSeed(null); setCodes([]); }
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  const confirmed = Boolean(factor?.confirmed_at);
  const verified = Boolean(confirmed && session?.mfa_verified_at &&
    session.mfa_factor_id === factor?.id && ["totp", "recovery_code"].includes(session.mfa_method ?? ""));
  const disabled = busy || !loaded || codes.length > 0;
  const validTotp = /^[0-9]{6}$/.test(code);
  const validRecovery = /^[0-9a-fA-F-]{32,64}$/.test(recovery);

  return (
    <div className="max-w-3xl space-y-5">
      <header>
        <h1 className="page-title">{tr("Account security", "امنیت حساب")}</h1>
        <p className="page-subtitle">{tr(
          "Manage your own authenticator and verify this session. This does not change organization policy or require MFA at every login.",
          "برنامه احراز هویت خود را مدیریت و همین نشست را تأیید کنید. این کار سیاست سازمان را تغییر نمی‌دهد و ورود دومرحله‌ای را برای همه ورودها اجباری نمی‌کند.",
        )}</p>
      </header>
      <p className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">{tr(
        "Use a trusted private device. Never share setup secrets, one-time codes or recovery codes in screenshots, messages or support requests.",
        "از دستگاه خصوصی و مطمئن استفاده کنید. کلید راه‌اندازی، کد یک‌بارمصرف یا کد بازیابی را در تصویر، پیام یا درخواست پشتیبانی به اشتراک نگذارید.",
      )}</p>
      {busy && <p role="status">{tr("Working…", "در حال انجام…")}</p>}
      {error !== null && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
        {error === 401 ? tr("Code or session rejected. Use a fresh code; sign in again if the session expired.", "کد یا نشست رد شد. از کد تازه استفاده کنید؛ اگر نشست منقضی شده دوباره وارد شوید.") :
          error === 403 ? tr("This action is not permitted. Verify this session if required.", "این اقدام مجاز نیست. در صورت نیاز همین نشست را تأیید کنید.") :
          tr("Security request failed. Check the current state before trying again.", "درخواست امنیتی ناموفق بود. پیش از تلاش مجدد وضعیت فعلی را بررسی کنید.")}
      </div>}
      {!loaded && !busy && <button className="secondary-button" onClick={() => window.location.reload()}>{tr("Reload security status", "بارگذاری مجدد وضعیت امنیتی")}</button>}
      {loaded && <>
        <section className="panel space-y-3 p-5">
          <h2 className="text-lg font-semibold">{tr("Authenticator (TOTP)", "برنامه احراز هویت (TOTP)")}</h2>
          <p data-testid="totp-state">{!factor ? tr("Not enrolled", "ثبت نشده") : confirmed ? tr("Confirmed", "تأیید شده") : tr("Confirmation pending", "در انتظار تأیید")}</p>
          <p data-testid="session-mfa-state">{verified ? tr("Current session verified with this factor", "نشست فعلی با این عامل تأیید شده است") : tr("Current session not verified with this factor", "نشست فعلی با این عامل تأیید نشده است")}</p>
          {!factor && <button className="primary-button" disabled={disabled} onClick={() => void run(async () => {
            const result = await enrollAccountTotp();
            setSeed({ id: result.factor_id, secret: result.secret });
          })}>{tr("Start authenticator setup", "شروع تنظیم برنامه احراز هویت")}</button>}
          {factor && !confirmed && <>
            {seed?.id === factor.id ? <div className="space-y-2 rounded border p-3">
              <p>{tr("Enter this setup key manually in your authenticator (time-based, SHA1, six digits, 30 seconds).", "این کلید را به‌صورت دستی در برنامه احراز هویت وارد کنید (زمان‌محور، SHA1، شش رقم، ۳۰ ثانیه).")}</p>
              <code data-testid="setup-key" className="block break-all select-all" dir="ltr">{seed.secret}</code>
            </div> : <p>{tr("Setup key is no longer visible. If you did not save it, cancel this pending setup and start again.", "کلید راه‌اندازی دیگر نمایش داده نمی‌شود. اگر آن را ذخیره نکرده‌اید، ثبت ناتمام را لغو و دوباره شروع کنید.")}</p>}
          </>}
          {factor && (!confirmed || !verified) && <form className="space-y-2" onSubmit={(event) => {
            event.preventDefault();
            if (!validTotp || disabled) return;
            const entered = code;
            void run(async () => {
              if (confirmed) await verifyAccountTotp(entered);
              else await confirmAccountTotp(factor.id, entered);
            });
          }}>
            <label htmlFor="totp-code" className="block">{tr("Authenticator code", "کد برنامه احراز هویت")}</label>
            <input id="totp-code" className="field" dir="ltr" type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={code} disabled={disabled} onChange={(e) => setCode(e.target.value)} />
            <button className="primary-button" disabled={disabled || !validTotp}>{confirmed ? tr("Verify this session", "تأیید این نشست") : tr("Confirm authenticator", "تأیید برنامه احراز هویت")}</button>
            {confirmed && <p className="text-sm text-slate-600">{tr("Use a new code, not the code used for confirmation.", "از کد جدید استفاده کنید، نه کدی که برای ثبت استفاده شد.")}</p>}
          </form>}
        </section>
        {confirmed && <section className="panel space-y-3 p-5">
          <h2 className="text-lg font-semibold">{tr("Recovery codes", "کدهای بازیابی")}</h2>
          {!verified && <form className="space-y-2" onSubmit={(event) => {
            event.preventDefault();
            if (!validRecovery || disabled) return;
            const entered = recovery;
            void run(async () => { await verifyAccountRecoveryCode(entered); });
          }}>
            <label htmlFor="recovery-code" className="block">{tr("One unused recovery code", "یک کد بازیابی استفاده‌نشده")}</label>
            <input id="recovery-code" className="field" dir="ltr" type="password" autoComplete="off" maxLength={64} value={recovery} disabled={disabled} onChange={(e) => setRecovery(e.target.value)} />
            <button className="secondary-button" disabled={disabled || !validRecovery}>{tr("Verify with recovery code", "تأیید با کد بازیابی")}</button>
          </form>}
          {verified && codes.length === 0 && <>
            <p>{tr("Generating a new set invalidates all unused old codes. Save the new set privately before leaving.", "تولید مجموعه جدید، کدهای استفاده‌نشده قبلی را باطل می‌کند. پیش از خروج مجموعه جدید را به‌صورت خصوصی ذخیره کنید.")}</p>
            <button className="secondary-button" disabled={disabled} onClick={() => void run(async () => {
              const result = await regenerateAccountRecoveryCodes();
              setCodes(result.recovery_codes);
            })}>{tr("Generate new recovery codes", "تولید کدهای بازیابی جدید")}</button>
          </>}
          {codes.length > 0 && <div className="space-y-3 rounded border p-3">
            <p>{tr("Shown once. Store offline in a secure place. Do not share.", "فقط یک‌بار نمایش داده می‌شوند. در محلی امن و آفلاین ذخیره کنید و به اشتراک نگذارید.")}</p>
            <ul data-testid="recovery-codes" className="space-y-1 font-mono text-sm" dir="ltr">{codes.map((value, i) => <li key={i}>{value}</li>)}</ul>
            <button className="secondary-button" disabled={busy} onClick={() => setCodes([])}>{tr("I have saved the codes — hide", "کدها را ذخیره کردم — پنهان کن")}</button>
          </div>}
        </section>}
        {factor && <section className="panel space-y-3 p-5">
          <h2 className="text-lg font-semibold">{tr("Remove authenticator", "حذف برنامه احراز هویت")}</h2>
          <p>{confirmed ? tr("Removing the factor also makes its recovery codes unusable. Verify this session first. Ensure you have an authorized recovery route before removal.", "حذف این عامل، کدهای بازیابی آن را نیز غیرقابل استفاده می‌کند. ابتدا نشست را تأیید کنید و قبل از حذف از وجود مسیر بازیابی مجاز مطمئن شوید.") : tr("Cancel an unfinished setup.", "ثبت ناتمام را لغو کنید.")}</p>
          <label className="flex items-center gap-2"><input type="checkbox" checked={ack} disabled={disabled || (confirmed && !verified)} onChange={(e) => setAck(e.target.checked)} />{tr("I understand and want to remove this factor", "متوجه هستم و می‌خواهم این عامل را حذف کنم")}</label>
          <button className="secondary-button" disabled={disabled || !ack || (confirmed && !verified)} onClick={() => void run(async () => {
            await revokeAccountTotp(factor.id);
            setSeed(null);
            setCodes([]);
          })}>{tr("Remove factor", "حذف عامل")}</button>
        </section>}
      </>}
    </div>
  );
}
