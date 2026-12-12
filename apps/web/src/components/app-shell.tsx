"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { LanguageSwitcher } from "@/components/language-switcher";
import { useLocale } from "@/components/locale-provider";
import { ApiError, getCurrentUser, logout } from "@/lib/api";
import type { TranslationKey } from "@/lib/i18n";
import type { CurrentUser } from "@/lib/types";

const nav: Array<{ href: string; labelKey: TranslationKey; mark: string }> = [
  { href: "/dashboard", labelKey: "nav.dashboard", mark: "D" },
  { href: "/claims", labelKey: "nav.claims", mark: "C" },
  { href: "/claims-workbench", labelKey: "nav.claimsWorkbench", mark: "12J" },
  { href: "/external-evidence", labelKey: "nav.externalEvidence", mark: "EX" },
  { href: "/ai-review", labelKey: "nav.aiReview", mark: "AI" },
  { href: "/ai-governance", labelKey: "nav.aiGovernance", mark: "G" },
  { href: "/ai-evaluation", labelKey: "nav.aiEvaluation", mark: "E" },
  { href: "/ai-operations", labelKey: "nav.aiOperations", mark: "12H" },
  { href: "/ai-integrations", labelKey: "nav.aiIntegrations", mark: "12I" },
  { href: "/pilot", labelKey: "nav.pilot", mark: "P" },
  { href: "/outreach", labelKey: "nav.outreach", mark: "O" },
];

const roleKeys: Record<string, TranslationKey> = {
  admin: "role.admin",
  claims_manager: "role.claims_manager",
  claims_handler: "role.claims_handler",
};

const focusableSelector = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { direction, t } = useLocale();
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [checking, setChecking] = useState(true);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const drawerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    getCurrentUser()
      .then(setUser)
      .catch((error) => {
        if (error instanceof ApiError && error.status === 401) router.replace("/login");
      })
      .finally(() => setChecking(false));
  }, [router]);

  useEffect(() => {
    setMobileNavOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileNavOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButtonRef.current?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setMobileNavOpen(false);
        requestAnimationFrame(() => menuButtonRef.current?.focus());
        return;
      }

      if (event.key !== "Tab") return;
      const drawer = drawerRef.current;
      if (!drawer) return;

      const focusable = Array.from(drawer.querySelectorAll<HTMLElement>(focusableSelector)).filter(
        (element) => element.getAttribute("aria-hidden") !== "true",
      );
      if (focusable.length === 0) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;

      if (!drawer.contains(active)) {
        event.preventDefault();
        first.focus();
        return;
      }

      if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [mobileNavOpen]);

  async function handleLogout() {
    try { await logout(); }
    finally { router.replace("/login"); router.refresh(); }
  }

  if (checking) {
    return (
      <div
        role="status"
        aria-live="polite"
        aria-busy="true"
        className="grid min-h-screen place-items-center bg-slate-50 text-sm text-slate-500"
      >
        {t("common.loadingSession")}
      </div>
    );
  }
  if (!user) return null;

  const canViewExternalEvidence = user.role === "admin";
  const roleKey = roleKeys[user.role];
  const roleLabel = roleKey ? t(roleKey) : user.role.replaceAll("_", " ");
  const sidebarSide = direction === "rtl" ? "right-0 border-l" : "left-0 border-r";
  const contentOffset = direction === "rtl" ? "lg:pr-64" : "lg:pl-64";
  const mobileDrawerSide = direction === "rtl" ? "right-0" : "left-0";
  const mobileNavLabel = direction === "rtl" ? "ناوبری اصلی" : "Primary navigation";
  const openNavLabel = direction === "rtl" ? "باز کردن منو" : "Open navigation";
  const closeNavLabel = direction === "rtl" ? "بستن منو" : "Close navigation";
  const skipLabel = direction === "rtl" ? "رفتن به محتوای اصلی" : "Skip to main content";

  function isActive(href: string) {
    return pathname === href || (href !== "/dashboard" && pathname.startsWith(`${href}/`));
  }

  function navLinks(onNavigate?: () => void) {
    return nav.filter((item) => item.href !== "/external-evidence" || canViewExternalEvidence).map((item) => {
      const active = isActive(item.href);
      return (
        <Link
          key={item.href}
          href={item.href}
          aria-current={active ? "page" : undefined}
          onClick={onNavigate}
          className={`mb-1 flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition ${active ? "bg-white/12 text-white" : "text-slate-300 hover:bg-white/7 hover:text-white"}`}
        >
          <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-md text-xs font-bold ${active ? "bg-cyan-400 text-slate-950" : "bg-white/8 text-slate-300"}`} dir="ltr">{item.mark}</span>
          <span>{t(item.labelKey)}</span>
        </Link>
      );
    });
  }

  return (
    <div className="min-h-screen bg-[#f5f7f9] text-slate-900">
      <a href="#main-content" className="skip-link">{skipLabel}</a>

      <aside className={`fixed inset-y-0 z-20 hidden w-64 flex-col border-slate-200 bg-[#0b1f2a] text-white lg:flex ${sidebarSide}`}>
        <div className="shrink-0 border-b border-white/10 px-6 py-6">
          <div className="flex items-center gap-3">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-white/15 bg-white/10 text-sm font-bold" dir="ltr">MC</div>
            <div>
              <div className="text-sm font-semibold tracking-wide">{t("product.name")}</div>
              <div className="mt-0.5 text-xs text-slate-300">{t("product.subtitle")}</div>
            </div>
          </div>
        </div>
        <nav aria-label={mobileNavLabel} className="min-h-0 flex-1 overflow-y-auto px-3 py-5">
          {navLinks()}
        </nav>
        <div className="shrink-0 border-t border-white/10 p-4">
          <div className="rounded-lg bg-white/6 p-3">
            <div className="truncate text-sm font-medium">{user.full_name}</div>
            <div className="mt-1 truncate text-xs text-slate-400" dir="ltr">{user.email}</div>
            <button onClick={handleLogout} className="mt-3 text-xs font-semibold text-cyan-300 hover:text-cyan-200">{t("common.signOut")}</button>
          </div>
        </div>
      </aside>

      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            className="absolute inset-0 h-full w-full bg-slate-950/55"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside
            ref={drawerRef}
            id="mobile-navigation"
            role="dialog"
            aria-modal="true"
            aria-label={mobileNavLabel}
            className={`absolute inset-y-0 ${mobileDrawerSide} flex w-[min(20rem,88vw)] flex-col bg-[#0b1f2a] text-white shadow-2xl`}
          >
            <div className="flex items-center justify-between border-b border-white/10 px-4 py-4">
              <div className="flex min-w-0 items-center gap-3">
                <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-white/15 bg-white/10 text-xs font-bold" dir="ltr">MC</div>
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold">{t("product.name")}</div>
                  <div className="truncate text-xs text-slate-300">{t("product.subtitle")}</div>
                </div>
              </div>
              <button
                ref={closeButtonRef}
                type="button"
                aria-label={closeNavLabel}
                onClick={() => {
                  setMobileNavOpen(false);
                  requestAnimationFrame(() => menuButtonRef.current?.focus());
                }}
                className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-white/15 text-xl leading-none text-slate-200 hover:bg-white/10 hover:text-white"
              >
                ×
              </button>
            </div>
            <nav aria-label={mobileNavLabel} className="flex-1 overflow-y-auto px-3 py-4">
              {navLinks(() => setMobileNavOpen(false))}
            </nav>
            <div className="border-t border-white/10 p-4">
              <div className="rounded-lg bg-white/6 p-3">
                <div className="truncate text-sm font-medium">{user.full_name}</div>
                <div className="mt-1 truncate text-xs text-slate-400" dir="ltr">{user.email}</div>
                <button onClick={handleLogout} className="mt-3 text-xs font-semibold text-cyan-300 hover:text-cyan-200">{t("common.signOut")}</button>
              </div>
            </div>
          </aside>
        </div>
      )}

      <div className={contentOffset}>
        <header className="sticky top-0 z-10 flex h-16 items-center justify-between border-b border-slate-200 bg-white/95 px-4 backdrop-blur md:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              ref={menuButtonRef}
              type="button"
              aria-label={openNavLabel}
              aria-expanded={mobileNavOpen}
              aria-controls="mobile-navigation"
              onClick={() => setMobileNavOpen(true)}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 lg:hidden"
            >
              <span aria-hidden="true" className="text-lg leading-none">☰</span>
            </button>
            <p className="truncate text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">{t("shell.secureWorkspace")}</p>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            <LanguageSwitcher compact />
            <span className="hidden text-sm text-slate-500 sm:inline">{roleLabel}</span>
            {user.role === "admin" && <Link href="/organization-users" className="secondary-button" aria-current={pathname === "/organization-users" ? "page" : undefined}>{direction === "rtl" ? "کاربران" : "Users"}</Link>}
            <Link href="/account-security" aria-label={direction === "rtl" ? "امنیت حساب" : "Account security"} aria-current={pathname === "/account-security" ? "page" : undefined} className="flex shrink-0 items-center gap-2 rounded-lg text-sm font-semibold text-slate-700 hover:text-cyan-800">
              <span className="hidden xl:inline">{direction === "rtl" ? "امنیت حساب" : "Account security"}</span>
              <span className="grid h-9 w-9 place-items-center rounded-full bg-slate-900 text-xs font-bold text-white" dir="ltr">{user.full_name.split(" ").slice(0, 2).map((part) => part[0]).join("").toUpperCase()}</span>
            </Link>
          </div>
        </header>
        <main id="main-content" tabIndex={-1} className="mx-auto max-w-[1500px] px-5 py-7 outline-none md:px-8">{children}</main>
      </div>
    </div>
  );
}
