"""Synthetic browser self-service TOTP and recovery lifecycle; no real accounts."""
from __future__ import annotations

import base64
import hashlib
import hmac
import os
import struct
import time

from playwright.sync_api import expect, sync_playwright

BASE = os.getenv("MCRI_WEB_URL", "http://127.0.0.1:3000").rstrip("/")
ORG = os.getenv("MCRI_DEMO_ORG_SLUG", "pilot")
EMAIL = os.getenv("MCRI_DEMO_EMAIL", "manager@demo.mcri.app")
PASSWORD = os.getenv("MCRI_DEMO_PASSWORD", "")


def totp(secret, step):
    key = base64.b32decode(secret + "=" * (-len(secret) % 8))
    digest = hmac.new(key, struct.pack(">Q", step), hashlib.sha1).digest()
    offset = digest[-1] & 15
    return str((struct.unpack(">I", digest[offset:offset+4])[0] & 0x7fffffff) % 1000000).zfill(6)


def main():
    if ORG != "pilot" or EMAIL != "manager@demo.mcri.app" or len(PASSWORD) < 12:
        raise SystemExit("Dedicated synthetic pilot account required")
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        page = browser.new_page()
        page.goto(BASE + "/login")
        page.get_by_label("Organization").fill(ORG)
        page.get_by_label("Email").fill(EMAIL)
        page.get_by_label("Password").fill(PASSWORD)
        page.get_by_role("button", name="Sign in").click()
        page.wait_for_url("**/dashboard")
        expect(page.get_by_role("link", name="Users", exact=True)).to_have_count(0)
        page.goto(BASE + "/organization-users")
        expect(page.locator("main#main-content").get_by_role("alert")).to_contain_text("Access denied")
        expect(page.get_by_role("table")).to_have_count(0)
        page.locator("main#main-content").get_by_role("link", name="Account security", exact=True).click()
        expect(page.get_by_role("heading", name="Account security")).to_be_visible()
        expect(page.get_by_test_id("totp-state")).to_have_text("Not enrolled")
        page.get_by_role("button", name="Start authenticator setup").click()
        setup = page.get_by_test_id("setup-key")
        expect(setup).to_be_visible()
        secret = setup.inner_text()
        step = int(time.time()) // 30
        page.get_by_label("Authenticator code").fill(totp(secret, step))
        page.get_by_role("button", name="Confirm authenticator").click()
        expect(page.get_by_test_id("totp-state")).to_have_text("Confirmed")
        expect(setup).to_have_count(0)
        expect(page.get_by_test_id("session-mfa-state")).to_have_text("Current session not verified with this factor")
        time.sleep(max(0, (step + 1) * 30 - time.time() + 2))
        page.get_by_label("Authenticator code").fill(totp(secret, int(time.time()) // 30))
        page.get_by_role("button", name="Verify this session").click()
        expect(page.get_by_test_id("session-mfa-state")).to_have_text("Current session verified with this factor")
        page.get_by_role("button", name="Generate new recovery codes").click()
        codes = page.get_by_test_id("recovery-codes")
        expect(codes.locator("li")).to_have_count(10)
        recovery = codes.locator("li").first.inner_text()
        assert page.evaluate("(secrets) => !secrets.some(s => JSON.stringify(localStorage).includes(s) || JSON.stringify(sessionStorage).includes(s))", [secret, recovery])
        page.get_by_role("button", name="I have saved the codes — hide").click()
        expect(codes).to_have_count(0)
        page.get_by_role("button", name="FA", exact=True).click()
        expect(page.get_by_role("heading", name="امنیت حساب")).to_be_visible()
        expect(page.locator("html")).to_have_attribute("dir", "rtl")
        page.get_by_role("button", name="EN", exact=True).click()
        # New browser context must not inherit the verified session.
        second = browser.new_page()
        second.goto(BASE + "/login")
        second.get_by_label("Organization").fill(ORG)
        second.get_by_label("Email").fill(EMAIL)
        second.get_by_label("Password").fill(PASSWORD)
        second.get_by_role("button", name="Sign in").click()
        second.wait_for_url("**/dashboard")
        second.get_by_role("link", name="Account security").click()
        expect(second.get_by_test_id("session-mfa-state")).to_have_text("Current session not verified with this factor")
        second.get_by_label("One unused recovery code").fill(recovery)
        second.get_by_role("button", name="Verify with recovery code").click()
        expect(second.get_by_test_id("session-mfa-state")).to_have_text("Current session verified with this factor")
        second.get_by_label("I understand and want to remove this factor").check()
        second.get_by_role("button", name="Remove factor").click()
        expect(second.get_by_test_id("totp-state")).to_have_text("Not enrolled")
        browser.close()
    print("Synthetic account security UI E2E passed.")


if __name__ == "__main__":
    main()
