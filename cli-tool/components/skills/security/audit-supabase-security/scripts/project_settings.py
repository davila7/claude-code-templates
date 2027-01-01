#!/usr/bin/env python3
"""Read a Supabase project's security settings and judge them. Read only.

Sends GET requests to api.supabase.com and nothing else. The responses hold
secrets (SMTP password, CAPTCHA secret, keys), so only the fields judged here
are ever printed.

Usage: SUPABASE_ACCESS_TOKEN=... project_settings.py <project-ref> [--json]
"""
import argparse
import http.client
import ipaddress
import json
import os
import re
import sys
import urllib.error
import urllib.request

API = "https://api.supabase.com/v1/projects/"
NOTIFICATIONS = ("password_changed", "email_changed", "mfa_factor_enrolled", "mfa_factor_unenrolled")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def fetch(ref, path, token):
    """Return (data, None) or (None, reason). Never returns the response body of an error."""
    request = urllib.request.Request(
        API + ref + path,
        headers={
            "Authorization": "Bearer " + token,
            "Accept": "application/json",
            "User-Agent": "audit-supabase-security/1.0 (read-only)",
        },
    )
    try:
        with urllib.request.build_opener(NoRedirect).open(request, timeout=20) as response:
            return json.load(response), None
    except urllib.error.HTTPError as error:
        reasons = {401: "token rejected", 403: "token lacks this permission", 404: "project or setting not found"}
        return None, reasons.get(error.code, "HTTP %d" % error.code)
    except (OSError, http.client.HTTPException, ValueError) as error:
        return None, "request failed (%s)" % type(error).__name__


def providers_on(auth):
    found = []
    for key, value in auth.items():
        match = re.fullmatch(r"external_([a-z0-9_]+)_enabled", key)
        if match and value is True:
            found.append(match.group(1))
    if auth.get("saml_enabled") is True:
        found.append("saml")
    return sorted(found)


def judge_auth(auth, add):
    def flag(check, key, good, bad, status="fail", good_status="pass"):
        value = auth.get(key)
        if not isinstance(value, bool):
            add(check, "unknown", "not reported by the API")
        else:
            add(check, good_status if value else status, good if value else bad)

    providers = providers_on(auth)
    signup_off = auth.get("disable_signup")
    if not providers and signup_off is True:
        add("sign-in", "pass", "no provider enabled and sign-up off: Auth is closed")
        return
    add("sign-in", "info", "providers on: " + (", ".join(providers) or "none"))
    if isinstance(signup_off, bool):
        add("open-sign-up", "info", "sign-up is off" if signup_off else "anyone can create an account")
    else:
        add("open-sign-up", "unknown", "not reported by the API")

    flag("captcha", "security_captcha_enabled", "on", "off: sign-up, sign-in and reset accept bots")
    flag("passkeys", "passkey_enabled", "available: passwords may still work, and few users may have one", "off: Supabase's first recommendation against credential attacks", "warn", "info")
    if "email" in providers:
        flag("leaked-passwords", "password_hibp_enabled", "on", "off (needs Pro or higher)")
        auto = auth.get("mailer_autoconfirm")
        if isinstance(auto, bool):
            add("email-confirmation", "fail" if auto else "pass",
                "off: accounts work without proving the email" if auto else "required")
        else:
            add("email-confirmation", "unknown", "not reported by the API")
        length = auth.get("password_min_length")
        if isinstance(length, int):
            add("password-length", "pass" if length >= 8 else "warn", "minimum %d" % length)
        expiry = auth.get("mailer_otp_exp")
        if isinstance(expiry, int):
            add("email-link-expiry", "pass" if expiry <= 3600 else "fail", "%d seconds" % expiry)
        add("custom-smtp", "pass" if auth.get("smtp_host") else "warn",
            "set" if auth.get("smtp_host") else "not set: emails use the built-in sender")
        off = [n for n in NOTIFICATIONS if auth.get("mailer_notifications_%s_enabled" % n) is not True]
        add("security-emails", "warn" if off else "pass", "off for: " + ", ".join(off) if off else "on")
    if "anonymous_users" in providers:
        add("anonymous-sign-in", "warn", "on: anonymous users get the authenticated role")
    if auth.get("sms_test_otp"):
        add("test-phone-codes", "fail", "test phone numbers with fixed codes are set")
    flag("mfa-for-users", "mfa_totp_enroll_enabled", "users can enroll an authenticator app; D7 counts who did", "off", "warn", "info")
    redirects = [u.strip() for u in str(auth.get("uri_allow_list") or "").split(",") if u.strip()]
    wide = [u for u in redirects if re.match(r"^(\*+|https?://\*)", u)]
    add("redirect-urls", "warn" if wide else "pass",
        "%d of %d start with a wildcard host" % (len(wide), len(redirects)) if wide else "%d allowed" % len(redirects))
    limits = ["%s=%s" % (k[len("rate_limit_"):], auth[k]) for k in sorted(auth)
              if re.fullmatch(r"rate_limit_[a-z0-9_]+", k) and isinstance(auth[k], int)]
    if limits:
        add("rate-limits", "info", ", ".join(limits))


def covers_everything(ranges):
    """True if the ranges together span all of IPv4 or IPv6, e.g. 0.0.0.0/1 + 128.0.0.0/1."""
    networks = [ipaddress.ip_network(r, strict=False) for r in ranges]
    return any(merged.prefixlen == 0
               for version in (4, 6)
               for merged in ipaddress.collapse_addresses(n for n in networks if n.version == version))


def judge_network(data, add):
    config = data.get("config")
    if not isinstance(config, dict) or "status" not in data:
        add("network-restrictions", "unknown", "not reported by the API")
        return
    ranges = set(config.get("dbAllowedCidrs") or []) | set(config.get("dbAllowedCidrsV6") or [])
    try:
        everything = covers_everything(ranges)
    except ValueError:
        add("network-restrictions", "unknown", "the API returned a range this script cannot read")
        return
    if data.get("status") != "applied" or not ranges or everything:
        add("network-restrictions", "warn", "any IP can try to log in to Postgres")
    else:
        add("network-restrictions", "pass", "%d ranges allowed" % len(ranges))


def judge_ssl(data, add):
    config = data.get("currentConfig")
    if not isinstance(config, dict) or not isinstance(config.get("database"), bool):
        add("ssl-enforcement", "unknown", "not reported by the API")
        return
    on = config["database"] and data.get("appliedSuccessfully") is True
    add("ssl-enforcement", "pass" if on else "warn", "on" if on else "off: Postgres accepts unencrypted connections")


def judge_data_api(data, add):
    add("exposed-schemas", "info", str(data.get("db_schema") or "none"))


def judge_functions(data, add):
    data = [f for f in data if not (isinstance(f, dict) and f.get("status") == "REMOVED")]
    functions = [f for f in data if isinstance(f, dict)]
    public = sorted(str(f.get("slug")) for f in functions if f.get("verify_jwt") is False)
    unclear = len(data) - sum(isinstance(f.get("verify_jwt"), bool) for f in functions)
    if unclear:
        add("edge-functions-unclear", "unknown", "%d do not report their JWT setting" % unclear)
    if public:
        add("edge-functions", "warn", "no JWT check, read their code: " + ", ".join(public))
    elif not unclear:
        add("edge-functions", "pass", "%d deployed, all check the JWT" % len(data))


def judge_legacy_keys(data, add):
    on = data.get("enabled")
    if not isinstance(on, bool):
        add("legacy-keys", "unknown", "not reported by the API")
        return
    add("legacy-keys", "warn" if on else "pass",
        "anon and service_role still work: move to publishable and secret keys" if on else "disabled")


def judge_upgrade(data, add):
    current, latest = data.get("current_app_version"), data.get("latest_app_version")
    if not current or not latest:
        add("postgres-version", "unknown", "not reported by the API")
    elif current == latest:
        add("postgres-version", "pass", str(current))
    else:
        add("postgres-version", "warn", "%s, latest is %s" % (current, latest))


CHECKS = (
    ("auth-config", "/config/auth", judge_auth),
    ("network-restrictions", "/network-restrictions", judge_network),
    ("ssl-enforcement", "/ssl-enforcement", judge_ssl),
    ("exposed-schemas", "/postgrest", judge_data_api),
    ("edge-functions", "/functions", judge_functions),
    ("legacy-keys", "/api-keys/legacy", judge_legacy_keys),
    ("postgres-version", "/upgrade/eligibility", judge_upgrade),
)


def main():
    parser = argparse.ArgumentParser(description="Read-only check of a Supabase project's security settings.")
    parser.add_argument("ref", help="project ref: the 20 letters before .supabase.co")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    if not re.fullmatch(r"[a-z]{20}", args.ref):
        parser.error("the project ref is 20 lowercase letters")
    token = os.environ.get("SUPABASE_ACCESS_TOKEN", "").strip()
    if not token:
        sys.exit("Set SUPABASE_ACCESS_TOKEN in this shell (read-only token, scoped to the project).")

    results = []

    def add(check, status, detail):
        results.append({"check": check, "status": status, "detail": detail})

    for name, path, judge in CHECKS:
        data, reason = fetch(args.ref, path, token)
        if reason:
            add(name, "unknown", reason)
        elif not isinstance(data, list if judge is judge_functions else dict):
            add(name, "unknown", "unexpected response")
        else:
            judge(data, add)

    if args.json:
        print(json.dumps(results, indent=2))
    else:
        for row in results:
            print("%-8s %-22s %s" % (row["status"].upper(), row["check"], row["detail"]))
    sys.exit(0 if any(r["status"] != "unknown" for r in results) else 1)


if __name__ == "__main__":
    main()
