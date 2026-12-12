"""Hosted-only verified Admin UI rehearsal in a separate synthetic tenant."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
from pathlib import Path
import secrets
import struct
import subprocess
import time

from playwright.sync_api import expect, sync_playwright

WEB = "http://127.0.0.1:3000"
API = "http://127.0.0.1:8000/api/v1"
ROOT = Path(__file__).resolve().parents[2]
BOOTSTRAP = """
import json, os, sys
from urllib.parse import urlsplit
from app.core.config import get_settings
from app.modules.auth import seed
settings = get_settings()
db = urlsplit(settings.database_url)
assert settings.app_env == "test" and db.hostname == "db" and db.path == "/mcri_ci"
assert settings.ai_provider == "disabled"
values = json.load(sys.stdin)
assert values["MCRI_BOOTSTRAP_ORG_SLUG"].startswith("synthetic-ui-")
os.environ.update(values)
seed.main()
"""


def admitted():
    return (
        os.getenv("GITHUB_ACTIONS") == "true"
        and os.getenv("RUNNER_ENVIRONMENT") == "github-hosted"
        and os.getenv("APP_ENV") == "test"
        and os.getenv("POSTGRES_DB") == "mcri_ci"
        and os.getenv("MCRI_SYNTHETIC_ONLY_CONFIRM") == "YES"
        and os.getenv("MCRI_COMPOSE_ENV_FILE") == ".env.ci"
        and os.getenv("MCRI_WEB_URL") == WEB
        and os.getenv("NEXT_PUBLIC_API_BASE_URL") == API
        and not any(k in os.environ for k in ("DOCKER_HOST", "DOCKER_CONTEXT", "COMPOSE_FILE", "COMPOSE_PROJECT_NAME"))
    )


def totp(secret, step):
    key = base64.b32decode(secret + "=" * (-len(secret) % 8))
    digest = hmac.new(key, struct.pack(">Q", step), hashlib.sha1).digest()
    offset = digest[-1] & 15
    return str((struct.unpack(">I", digest[offset:offset+4])[0] & 0x7fffffff) % 1000000).zfill(6)


def sign_in(page, slug, email, password):
    page.goto(WEB + "/login")
    page.get_by_label("Organization").fill(slug)
    page.get_by_label("Email").fill(email)
    page.get_by_label("Password").fill(password)
    page.get_by_role("button", name="Sign in", exact=True).click()
    page.wait_for_url("**/dashboard")


def main():
    if not admitted():
        raise SystemExit("Hosted dedicated synthetic browser scope required")
    slug = "synthetic-ui-" + secrets.token_hex(6)
    admin_email = "admin@example.com"
    handler_email = "handler@example.com"
    admin_password, handler_password = (secrets.token_urlsafe(30) for _ in range(2))
    bootstrap = subprocess.run(
        ["docker", "compose", "--env-file", ".env.ci", "exec", "-T", "api", "python", "-c", BOOTSTRAP],
        cwd=ROOT, input=json.dumps({
            "MCRI_BOOTSTRAP_ORG_NAME": "Fictional User Directory UI",
            "MCRI_BOOTSTRAP_ORG_SLUG": slug,
            "MCRI_BOOTSTRAP_ADMIN_EMAIL": admin_email,
            "MCRI_BOOTSTRAP_ADMIN_PASSWORD": admin_password,
        }), text=True, capture_output=True, timeout=60,
    )
    if bootstrap.returncode:
        raise RuntimeError("synthetic_admin_bootstrap_failed")
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": 1440, "height": 900})
        sign_in(page, slug, admin_email, admin_password)
        me = page.request.get(API + "/auth/me")
        assert me.status == 200 and me.json()["role"] == "admin"
        denied = page.request.post(API + "/users", data={
            "email": handler_email, "full_name": "Fictional Handler",
            "password": handler_password, "role": "claims_handler",
        })
        assert denied.status == 403

        page.get_by_role("link", name="Users", exact=True).click()
        expect(page.locator("main#main-content").get_by_role("alert")).to_contain_text("Access denied")
        expect(page.get_by_role("table")).to_have_count(0)
        page.locator("main#main-content").get_by_role("link", name="Account security", exact=True).click()
        expect(page.get_by_test_id("totp-state")).to_have_text("Not enrolled")
        page.get_by_role("button", name="Start authenticator setup").click()
        setup = page.get_by_test_id("setup-key")
        expect(setup).to_be_visible()
        secret = setup.inner_text()
        step = int(time.time()) // 30
        page.get_by_label("Authenticator code").fill(totp(secret, step))
        page.get_by_role("button", name="Confirm authenticator").click()
        expect(page.get_by_test_id("totp-state")).to_have_text("Confirmed")
        time.sleep(max(0, (step + 1) * 30 - time.time() + 2))
        page.get_by_label("Authenticator code").fill(totp(secret, int(time.time()) // 30))
        page.get_by_role("button", name="Verify this session").click()
        expect(page.get_by_test_id("session-mfa-state")).to_have_text("Current session verified with this factor")
        page.get_by_role("link", name="Users", exact=True).click()
        directory = page.get_by_role("table", name="Membership directory")
        expect(directory).to_be_visible()
        expect(directory.locator("tbody tr")).to_have_count(1)
        expect(page.get_by_role("heading", name="Organization MFA policy (read only)")).to_be_visible()
        page.get_by_role("button", name="Add claims user", exact=True).click()
        page.get_by_label("Full name", exact=True).fill("Fictional Handler")
        page.get_by_label("New user email", exact=True).fill(handler_email)
        page.get_by_label("Initial password", exact=True).fill(handler_password)
        page.get_by_label("Claims role", exact=True).select_option("claims_handler")
        page.get_by_label("I confirm this authorized new membership", exact=True).check()
        page.get_by_role("button", name="Create user", exact=True).click()
        expect(page.get_by_text("User created.", exact=False)).to_be_visible()
        expect(directory.locator("tbody tr")).to_have_count(2)
        expect(page.get_by_label("Initial password", exact=True)).to_have_count(0)
        handler = browser.new_page()
        sign_in(handler, slug, handler_email, handler_password)
        own = directory.get_by_role("row").filter(has_text=admin_email)
        expect(own.get_by_role("button")).to_have_count(0)
        row = directory.get_by_role("row").filter(has_text=handler_email)
        expect(row).to_be_visible()
        row.get_by_role("button", name="Deactivate", exact=True).click()
        submit = page.get_by_role("button", name="Confirm deactivation", exact=True)
        expect(submit).to_be_disabled()
        page.get_by_label("Approved change ticket reference (no secrets)", exact=True).fill("synthetic-ui-offboard")
        page.get_by_label("I confirm the authorized local offboarding", exact=True).check()
        expect(submit).to_be_enabled()
        submit.click()
        expect(page.get_by_text("Local sessions revoked:", exact=False)).to_contain_text("1")
        expect(directory.get_by_role("row").filter(has_text=handler_email)).to_contain_text("Inactive")
        assert handler.request.get(API + "/auth/me").status == 401
        rejected = handler.request.post(API + "/auth/login", data={
            "organization_slug": slug, "email": handler_email, "password": handler_password,
        })
        assert rejected.status == 401
        page.get_by_role("button", name="FA", exact=True).click()
        expect(page.get_by_role("heading", name="کاربران سازمان")).to_be_visible()
        expect(page.locator("html")).to_have_attribute("dir", "rtl")
        browser.close()
    print("Hosted synthetic verified-admin directory and local offboarding UI passed.")


if __name__ == "__main__":
    main()
