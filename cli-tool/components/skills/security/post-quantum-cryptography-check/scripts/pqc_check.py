#!/usr/bin/env python3
"""Read-only post-quantum cryptography and transport-security check for a project's public hosts.

Checks what any visitor can observe (TLS versions, certificate, post-quantum
key exchange, HTTPS redirect, security headers, DNSSEC, CAA, email
anti-spoofing) and, when CLOUDFLARE_API_TOKEN is set and a host is behind
Cloudflare, reads the zone settings and the last hours of TLS traffic.

It never changes anything: every network call is a TLS handshake, an HTTP
GET, a DNS-over-HTTPS lookup, a Cloudflare API GET or a GraphQL *query*.
Python 3.9+ standard library only.

Usage:
  python3 pqc_check.py example.com www.example.com [--json] [--hours 24]
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import http.client
import ipaddress
import json
import os
import secrets
import socket
import ssl
import struct
import sys
import urllib.error
import urllib.parse
import urllib.request
import warnings

warnings.filterwarnings("ignore", category=DeprecationWarning)

TIMEOUT = 8
TLS_PORT = 443  # change only to test against a local server
UA = "post-quantum-cryptography-check/1.0 (read-only)"
CF_API = "https://api.cloudflare.com/client/v4"
DOH = "https://dns.google/resolve"

LEVELS = {
    0: "Unprotected",
    1: "Basic",
    2: "Standard",
    3: "Hardened",
    4: "Post-quantum ready",
}

# ---------------------------------------------------------------- helpers


def check(cid, level, status, title, evidence, fix=""):
    """status: pass | fail | warn | unknown | info. Only 'fail' blocks a level."""
    return {
        "id": cid,
        "level": level,
        "status": status,
        "title": title,
        "evidence": evidence,
        "fix": fix if status in ("fail", "warn", "unknown") else "",
    }


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None  # a redirect becomes an HTTPError, so a token never follows one


_OPENER = urllib.request.build_opener(_NoRedirect)


def http_json(url, headers=None, data=None):
    req = urllib.request.Request(url, headers={"User-Agent": UA, **(headers or {})}, data=data)
    with _OPENER.open(req, timeout=TIMEOUT) as r:
        return json.load(r)


def doh(name, rtype, do=False):
    q = urllib.parse.urlencode({"name": name, "type": rtype, **({"do": "1"} if do else {})})
    return http_json(f"{DOH}?{q}", headers={"Accept": "application/dns-json"})


def txt_records(name):
    try:
        ans = doh(name, "TXT").get("Answer", [])
    except Exception:
        return None
    out = []
    for a in ans:
        if a.get("type") == 16:
            out.append("".join(part for part in a["data"].split('"') if part.strip()))
    return out


# ------------------------------------------------------------- TLS probes

TLS_VERSIONS = [
    ("TLS 1.0", ssl.TLSVersion.TLSv1),
    ("TLS 1.1", ssl.TLSVersion.TLSv1_1),
    ("TLS 1.2", ssl.TLSVersion.TLSv1_2),
    ("TLS 1.3", ssl.TLSVersion.TLSv1_3),
]


def probe_version(host, version):
    """True = server accepted, False = server refused, None = could not test."""
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    try:
        if version < ssl.TLSVersion.TLSv1_2:
            ctx.set_ciphers("ALL:@SECLEVEL=0")
        ctx.minimum_version = version
        ctx.maximum_version = version
    except (ValueError, ssl.SSLError):
        return None
    try:
        with socket.create_connection((host, TLS_PORT), timeout=TIMEOUT) as s:
            with ctx.wrap_socket(s, server_hostname=host) as t:
                return t.version() is not None
    except ssl.SSLError as e:
        # "no protocols available": the local OpenSSL cannot speak this version
        return None if "no protocols available" in str(e).lower() else False
    except (ConnectionResetError, ConnectionAbortedError):
        return False
    except OSError:
        return None


def probe_dhe(host, seclevel):
    """Does the server accept a TLS 1.2 finite-field DHE suite?

    seclevel 2 only accepts DH groups of 2048 bits or more, seclevel 0 any
    size, so (False at 2, True at 0) means a group under 2048 bits.
    True = accepted, False = refused, None = could not test.
    """
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    try:
        ctx.minimum_version = ssl.TLSVersion.TLSv1_2
        ctx.maximum_version = ssl.TLSVersion.TLSv1_2
        ctx.set_ciphers(f"kDHE:@SECLEVEL={seclevel}")
    except (ValueError, ssl.SSLError):
        return None
    try:
        with socket.create_connection((host, TLS_PORT), timeout=TIMEOUT) as s:
            with ctx.wrap_socket(s, server_hostname=host) as t:
                return "DHE" in (t.cipher() or ("",))[0]
    except ssl.SSLError as e:
        return None if "no protocols available" in str(e).lower() or "no cipher" in str(e).lower() else False
    except (ConnectionResetError, ConnectionAbortedError):
        return False
    except OSError:
        return None


def certificate(host):
    ctx = ssl.create_default_context()
    try:
        with socket.create_connection((host, TLS_PORT), timeout=TIMEOUT) as s:
            with ctx.wrap_socket(s, server_hostname=host) as t:
                cert = t.getpeercert()
                der = t.getpeercert(binary_form=True)
                cipher = t.cipher()
                version = t.version()
    except ssl.SSLCertVerificationError as e:
        return {"valid": False, "error": e.verify_message or str(e)}
    except (OSError, ssl.SSLError) as e:
        return {"valid": None, "error": str(e)}
    not_after = dt.datetime.fromtimestamp(ssl.cert_time_to_seconds(cert["notAfter"]), dt.timezone.utc)
    issuer = dict(x[0] for x in cert.get("issuer", ()))
    return {
        "valid": True,
        "notAfter": not_after.isoformat(),
        "daysLeft": (not_after - dt.datetime.now(dt.timezone.utc)).days,
        "issuer": issuer.get("organizationName") or issuer.get("commonName"),
        "negotiated": version,
        "cipher": cipher[0] if cipher else None,
        "key": cert_key_algorithm(der),
    }


# Certificate public key, read from the DER (the ssl module does not expose it).
# Only the SubjectPublicKeyInfo is parsed: algorithm OID, curve OID, RSA size.

_KEY_OIDS = {
    "1.2.840.113549.1.1.1": "RSA",
    "1.2.840.10045.2.1": "EC",
    "1.3.101.112": "Ed25519",
    "1.3.101.113": "Ed448",
    "1.2.840.10040.4.1": "DSA",
    "2.16.840.1.101.3.4.3.17": "ML-DSA-44",
    "2.16.840.1.101.3.4.3.18": "ML-DSA-65",
    "2.16.840.1.101.3.4.3.19": "ML-DSA-87",
}
_CURVE_OIDS = {"1.2.840.10045.3.1.7": "P-256", "1.3.132.0.34": "P-384", "1.3.132.0.35": "P-521", "1.3.132.0.33": "P-224"}


def _der(buf, i):
    """(tag, value_start, value_end) of the DER element at i."""
    tag, ln = buf[i], buf[i + 1]
    i += 2
    if ln & 0x80:
        n = ln & 0x7F
        ln = int.from_bytes(buf[i:i + n], "big")
        i += n
    return tag, i, i + ln


def _children(buf, start, end):
    out, i = [], start
    while i < end:
        el = _der(buf, i)
        out.append(el)
        i = el[2]
    return out


def _oid(b):
    vals, v = [], 0
    for x in b:
        v = (v << 7) | (x & 0x7F)
        if not x & 0x80:
            vals.append(v)
            v = 0
    first = min(vals[0] // 40, 2)
    return ".".join(map(str, [first, vals[0] - 40 * first] + vals[1:]))


def cert_key_algorithm(der):
    """'ECDSA P-256', 'RSA 2048', 'Ed25519', ... or None if it cannot be read."""
    try:
        _, s, e = _der(der, 0)                       # Certificate
        _, s, e = _children(der, s, e)[0]            # tbsCertificate
        tbs = _children(der, s, e)
        if tbs[0][0] == 0xA0:                        # [0] version
            tbs = tbs[1:]
        _, s, e = tbs[5]                             # subjectPublicKeyInfo
        alg, bits = _children(der, s, e)
        params = _children(der, alg[1], alg[2])
        name = _KEY_OIDS.get(_oid(der[params[0][1]:params[0][2]]), "unknown")
        if name == "EC" and len(params) > 1 and params[1][0] == 0x06:
            return "ECDSA " + _CURVE_OIDS.get(_oid(der[params[1][1]:params[1][2]]), "other curve")
        if name == "RSA":
            _, s, e = _der(der, bits[1] + 1)         # skip the BIT STRING's unused-bits byte
            _, ms, me = _children(der, s, e)[0]      # modulus
            return f"RSA {int.from_bytes(der[ms:me], 'big').bit_length()}"
        return name
    except Exception:
        return None


# Key algorithm -> (status, what NIST's revised transition table says).
# Source: NIST, csrc.nist.gov/projects/crypto-transitions (revised 2026-12),
# cited by the US government joint statement of 2026-12-30.
def key_algorithm_verdict(key):
    if not key or key == "unknown":
        return "info", "could not read the key algorithm"
    if key.startswith("ML-DSA"):
        return "pass", "post-quantum signature (ML-DSA, FIPS 204)"
    if key == "DSA":
        return "warn", "DSA: signing already disallowed by NIST; the statement lists it among the most vulnerable, to replace immediately"
    if key.startswith("RSA "):
        n = int(key.split()[1])
        if n < 2048:
            return "warn", f"RSA {n}: already disallowed by NIST for signing"
        return "info", f"RSA {n}: acceptable through 2028, deprecated from 2029, planned disallowed after 2032"
    if key == "ECDSA other curve":
        return "info", "ECDSA on a curve outside NIST's table (not classified here)"
    if key in ("ECDSA P-256", "ECDSA P-224", "Ed25519"):
        return "info", f"{key}: deprecated by NIST now, disallowed for new signatures after 2027-12-31 (P-256 and Ed25519 are named in the 2026-12-30 statement)"
    if key in ("ECDSA P-384", "ECDSA P-521", "Ed448"):
        return "info", f"{key}: acceptable through 2028, deprecated from 2029, planned disallowed after 2032"
    return "info", key


# Hybrid post-quantum key exchange (X25519MLKEM768, IANA group 0x11EC).
# Python's ssl module cannot pick key-exchange groups, so this sends a minimal
# TLS 1.3 ClientHello that offers only an X25519MLKEM768 key share and reads
# the server's first answer. Nothing is decrypted and the handshake is dropped.

GROUP_NAMES = {0x11EC: "X25519MLKEM768", 0x001D: "X25519", 0x0017: "P-256", 0x0018: "P-384", 0x6399: "X25519Kyber768Draft00"}
HRR_RANDOM = hashlib.sha256(b"HelloRetryRequest").digest()


def _mlkem768_dummy_ek():
    # Encapsulation key = ByteEncode12 of 768 coefficients < q (3329) + 32-byte rho.
    # Coefficients must be < q or a FIPS 203 server rejects the key.
    coeffs = [secrets.randbelow(3329) for _ in range(768)]
    out = bytearray()
    for a, b in zip(coeffs[0::2], coeffs[1::2]):
        out += bytes((a & 0xFF, (a >> 8) | ((b & 0x0F) << 4), b >> 4))
    return bytes(out) + secrets.token_bytes(32)


def _ext(etype, body):
    return struct.pack("!HH", etype, len(body)) + body


def _client_hello(host):
    share = _mlkem768_dummy_ek() + secrets.token_bytes(32)  # ML-KEM ek || X25519
    name = host.encode("idna")
    exts = b"".join([
        _ext(0, struct.pack("!HBH", len(name) + 3, 0, len(name)) + name),
        _ext(10, struct.pack("!H", 6) + struct.pack("!HHH", 0x11EC, 0x001D, 0x0017)),
        _ext(13, struct.pack("!H", 18) + struct.pack("!9H", 0x0403, 0x0804, 0x0401, 0x0503, 0x0805, 0x0501, 0x0806, 0x0601, 0x0807)),
        _ext(43, b"\x02\x03\x04"),
        _ext(45, b"\x01\x01"),
        _ext(16, struct.pack("!HB", 9, 8) + b"http/1.1"),
        _ext(51, struct.pack("!H", len(share) + 4) + struct.pack("!HH", 0x11EC, len(share)) + share),
    ])
    body = (b"\x03\x03" + secrets.token_bytes(32) + b"\x20" + secrets.token_bytes(32)
            + struct.pack("!H", 6) + struct.pack("!HHH", 0x1301, 0x1302, 0x1303) + b"\x01\x00"
            + struct.pack("!H", len(exts)) + exts)
    hs = b"\x01" + len(body).to_bytes(3, "big") + body
    return b"\x16\x03\x01" + struct.pack("!H", len(hs)) + hs


def _recv(sock, n):
    buf = b""
    while len(buf) < n:
        chunk = sock.recv(n - len(buf))
        if not chunk:
            raise ConnectionError("closed")
        buf += chunk
    return buf


def probe_pq(host):
    """Returns {'pq': True|False|None, 'group': name, 'detail': str}."""
    try:
        with socket.create_connection((host, TLS_PORT), timeout=TIMEOUT) as s:
            s.sendall(_client_hello(host))
            rtype, _, length = struct.unpack("!BHH", _recv(s, 5))
            rec = _recv(s, length)
    except (OSError, ConnectionError) as e:
        return {"pq": None, "group": None, "detail": f"no answer: {e}"}
    if rtype == 0x15:
        alert = rec[1] if len(rec) > 1 else None
        why = "server does not speak TLS 1.3" if alert == 70 else f"server refused the hybrid key share (TLS alert {alert})"
        return {"pq": False, "group": None, "detail": why}
    if rtype != 0x16 or not rec or rec[0] != 0x02:
        return {"pq": None, "group": None, "detail": "unexpected answer"}
    try:
        p = 4 + 2  # handshake header + legacy_version
        random = rec[p:p + 32]
        p += 32
        p += 1 + rec[p]  # session id
        p += 3  # cipher suite + compression
        ext_len = struct.unpack("!H", rec[p:p + 2])[0]
        p += 2
        end = p + ext_len
        group = None
        while p + 4 <= end:
            etype, elen = struct.unpack("!HH", rec[p:p + 4])
            if etype == 51:
                group = struct.unpack("!H", rec[p + 4:p + 6])[0]
            p += 4 + elen
    except (struct.error, IndexError):
        return {"pq": None, "group": None, "detail": "could not parse ServerHello"}
    hrr = random == HRR_RANDOM
    name = GROUP_NAMES.get(group, hex(group) if group is not None else None)
    if group == 0x11EC:
        return {"pq": True, "group": name, "detail": "server accepted X25519MLKEM768"}
    return {"pq": False, "group": name, "detail": ("server asked for a classical group instead" if hrr else "server answered without the hybrid group")}


TLS_OBSERVED = ("certificate", "certificate-expiry", "no-legacy-tls", "tls13", "tls12-still-accepted", "pq-key-exchange", "cert-key-algorithm", "no-weak-dh")


def tls_interceptor():
    """Issuer name if a TLS-inspecting proxy answers instead of real servers, else None.

    Corporate proxies, antivirus "web shields" and sandboxed agent containers
    re-terminate TLS, so the certificate, TLS versions and key exchange seen
    here would be the proxy's, not the server's.
    """
    c = certificate("www.google.com")
    if c.get("valid") and "google" not in (c.get("issuer") or "").lower():
        return c.get("issuer") or "unknown issuer"
    if c.get("valid") is False:
        return "a CA this machine does not trust"
    return None


# ---------------------------------------------------------- HTTP probes


def http_redirect(host):
    try:
        c = http.client.HTTPConnection(host, 80, timeout=TIMEOUT)
        c.request("GET", "/", headers={"User-Agent": UA})
        r = c.getresponse()
        loc = r.getheader("Location") or ""
        c.close()
        return {"open": True, "status": r.status, "location": loc}
    except ConnectionRefusedError:
        return {"open": False}
    except OSError as e:
        return {"open": None, "error": str(e)}


def _same_site(apex, b):
    b = b.lower().rstrip(".")
    return b == apex or b.endswith("." + apex)


def https_headers(host, apex):
    """First response (for HSTS) and final same-site response (for page headers)."""
    first = None
    url = f"https://{host}/"
    for _ in range(6):
        u = urllib.parse.urlsplit(url)
        try:
            c = http.client.HTTPSConnection(u.hostname, u.port or 443, timeout=TIMEOUT, context=ssl.create_default_context())
            c.request("GET", (u.path or "/") + (f"?{u.query}" if u.query else ""), headers={"User-Agent": UA, "Accept": "text/html"})
            r = c.getresponse()
            hdrs = {k.lower(): v for k, v in r.getheaders()}
            c.close()
        except (OSError, ssl.SSLError, http.client.HTTPException) as e:
            return {"error": str(e), "first": first}
        if first is None:
            first = {"status": r.status, "headers": hdrs}
        if r.status in (301, 302, 303, 307, 308) and hdrs.get("location"):
            nxt = urllib.parse.urljoin(url, hdrs["location"])
            if not nxt.startswith("https://"):
                return {"first": first, "final": {"status": r.status, "headers": hdrs, "url": url}, "downgrade": nxt}
            if not _same_site(apex, urllib.parse.urlsplit(nxt).hostname or ""):
                # never visit third-party sites; judge the headers we already have
                return {"first": first, "final": {"status": r.status, "headers": hdrs, "url": url}, "offsite": nxt}
            url = nxt
            continue
        return {"first": first, "final": {"status": r.status, "headers": hdrs, "url": url}}
    return {"first": first, "error": "too many redirects"}


# ---------------------------------------------------------- DNS checks


def zone_apex(host):
    labels = host.rstrip(".").split(".")
    for i in range(len(labels) - 1):
        cand = ".".join(labels[i:])
        try:
            ans = doh(cand, "SOA").get("Answer", [])
        except Exception:
            return None
        if any(a.get("type") == 6 and a.get("name", "").rstrip(".").lower() == cand.lower() for a in ans):
            return cand
    return ".".join(labels[-2:])


DNSSEC_ALGS = {5: "RSA/SHA-1", 7: "RSA/SHA-1", 8: "RSA/SHA-256", 10: "RSA/SHA-512", 13: "ECDSA P-256", 14: "ECDSA P-384", 15: "Ed25519", 16: "Ed448"}


def dnssec_algorithm(apex):
    try:
        keys = [a["data"].split() for a in doh(apex, "DNSKEY").get("Answer", []) if a.get("type") == 48]
        algs = sorted({int(k[2]) for k in keys if len(k) > 2 and k[2].isdigit()})
    except Exception as e:
        return check("dnssec-algorithm", 4, "info", "DNSSEC signing algorithm", f"lookup failed: {e}")
    names = ", ".join(f"{DNSSEC_ALGS.get(a, 'algorithm')} ({a})" for a in algs) or "no DNSKEY seen"
    note = ""
    if any(a in (5, 7) for a in algs):
        note = "; RSA/SHA-1 is obsolete: switch to algorithm 13 at your DNS provider"
    elif any(a in (13, 15) for a in algs):
        note = "; these use the same curves the 2026-12-30 statement names (P-256, Ed25519), but no post-quantum DNSSEC algorithm is standardized yet, so there is nothing to change today"
    return check("dnssec-algorithm", 4, "info", "DNSSEC signing algorithm", names + note)


def dns_checks(host, apex):
    out = []
    # DNSSEC: the resolver validated the answer (AD flag).
    try:
        r = doh(host, "A", do=True)
        ad = bool(r.get("AD"))
        cname = next((a["data"].rstrip(".") for a in r.get("Answer", []) if a.get("type") == 5), None)
        if ad:
            out.append(check("dnssec", 3, "pass", "DNSSEC signs the domain", "validated (AD=true)"))
            if host == apex:
                out.append(dnssec_algorithm(apex))
        elif cname and not cname.lower().endswith(apex.lower()) and doh(apex, "SOA", do=True).get("AD"):
            out.append(check("dnssec", 3, "warn", "DNSSEC signs the domain",
                             f"{apex} is signed, but {host} is a CNAME to {cname}, whose zone is not",
                             "Nothing to fix in your zone. Your provider's zone is unsigned; proxying the host through a CDN that answers with its own A/AAAA records would make it fully signed."))
        else:
            out.append(check("dnssec", 3, "fail", "DNSSEC signs the domain", "answers are not signed (AD=false)",
                             "Enable DNSSEC at your DNS provider, then add the DS record it gives you at your registrar. Expect up to ~15 min of intermittent SERVFAIL on some resolvers right after; do not remove the DS during that window."))
    except Exception as e:
        out.append(check("dnssec", 3, "unknown", "DNSSEC signs the domain", f"lookup failed: {e}", "Check again later."))
    # CAA: closest name with CAA records between host and apex.
    caa, where, failed = [], None, False
    labels = host.split(".")
    apex_len = len(apex.split("."))
    for i in range(0, len(labels) - apex_len + 1):
        name = ".".join(labels[i:])
        try:
            ans = [a for a in doh(name, "CAA").get("Answer", []) if a.get("type") == 257]
        except Exception:
            ans, failed = [], True
        if ans:
            caa, where = [a["data"] for a in ans], name
            break
    out.append(check("caa", 3, "pass" if caa else ("unknown" if failed else "fail"), "CAA limits who can issue certificates",
                     f"{where}: issuers " + ", ".join(sorted({c.split('"')[1].split(";")[0] for c in caa if '"' in c})) if caa else "no CAA record",
                     "Add CAA 'issue' records for the CAs you actually use (find them in Certificate Transparency logs, e.g. crt.sh). Behind Cloudflare, it adds its own CAs automatically."))
    # Email spoofing: SPF + DMARC on the apex.
    spf = txt_records(apex)
    dmarc = txt_records(f"_dmarc.{apex}")
    if spf is None or dmarc is None:
        out.append(check("email-spoofing", 3, "unknown", "Nobody can send email as your domain", "TXT lookup failed", "Check SPF and DMARC by hand."))
    else:
        spf_rec = next((t for t in spf if t.lower().startswith("v=spf1")), None)
        dm = next((t for t in dmarc if t.lower().startswith("v=dmarc1")), None)
        policy = None
        if dm:
            for part in dm.split(";"):
                k, _, v = part.strip().partition("=")
                if k.lower() == "p":
                    policy = v.strip().lower()
        spf_all = next((t for t in (spf_rec or "").lower().split() if t.lstrip("+-~?") == "all"), None)
        ok = spf_all in ("-all", "~all") and policy in ("quarantine", "reject")
        out.append(check("email-spoofing", 3, "pass" if ok else "fail", "Nobody can send email as your domain",
                         f"SPF: {spf_rec or 'none'} | DMARC: {dm or 'none'}",
                         "Publish SPF ending in -all or ~all (just 'v=spf1 -all' if the domain sends no mail; +all or ?all lets anyone send) and DMARC with p=quarantine or p=reject. Start at p=none with a rua address only to watch reports, then tighten."))
    return out


# ------------------------------------------------------- host checks


def host_checks(host, apex):
    out = []
    cert = certificate(host)
    if cert["valid"] is True:
        days = cert["daysLeft"]
        out.append(check("certificate", 1, "pass", "Valid HTTPS certificate", f"{cert['issuer']}, expires in {days} days ({cert['notAfter'][:10]})"))
        out.append(check("certificate-expiry", 2, "pass" if days >= 14 else "fail", "Certificate is not about to expire",
                         f"{days} days left", "Renew now and check that automatic renewal works."))
    else:
        out.append(check("certificate", 1, "fail" if cert["valid"] is False else "unknown", "Valid HTTPS certificate",
                         cert.get("error", "no TLS on port 443"),
                         "Serve HTTPS with a certificate from a public CA that covers this hostname."))
        return out, cert, None

    versions = {name: probe_version(host, v) for name, v in TLS_VERSIONS}
    legacy = [n for n in ("TLS 1.0", "TLS 1.1") if versions[n]]
    untested = [n for n in ("TLS 1.0", "TLS 1.1") if versions[n] is None]
    out.append(check("no-legacy-tls", 2, "fail" if legacy else ("unknown" if untested else "pass"),
                     "TLS 1.0 and 1.1 are off",
                     ("accepts " + ", ".join(legacy)) if legacy else ("could not test " + ", ".join(untested) + " from this machine" if untested else "refused"),
                     "Set the minimum TLS version to 1.2. Before going to 1.3, look at who still connects with 1.2 (see the traffic section)."))
    out.append(check("tls13", 2, "pass" if versions["TLS 1.3"] else ("unknown" if versions["TLS 1.3"] is None else "fail"),
                     "TLS 1.3 is on", "accepted" if versions["TLS 1.3"] else ("could not test" if versions["TLS 1.3"] is None else "not accepted"), "Enable TLS 1.3 on the server or CDN."))
    out.append(check("tls12-still-accepted", 2, "info", "TLS 1.2 accepted", "yes" if versions["TLS 1.2"] else ("could not test" if versions["TLS 1.2"] is None else ("no (TLS 1.3 only)" if versions["TLS 1.3"] else "no"))))

    if versions["TLS 1.2"]:
        dhe_strong = probe_dhe(host, 2)
        dhe_any = dhe_strong if dhe_strong else probe_dhe(host, 0)
        if dhe_strong is None and dhe_any is False:
            dhe_any = None  # level 2 untested: do not report a refusal
        if dhe_strong:
            out.append(check("no-weak-dh", 4, "warn", "No finite-field Diffie-Hellman",
                             "accepts TLS 1.2 DHE with a group of 2048 bits or more",
                             "Turn off the DHE cipher suites: ECDHE and the hybrid post-quantum group cover every current client. NIST deprecates finite-field DH with safe-prime groups of 2048+ bits from 2029."))
        elif dhe_any:
            out.append(check("no-weak-dh", 2, "fail", "No finite-field Diffie-Hellman",
                             "TLS 1.2 DHE refused at OpenSSL security level 2 but accepted at level 0 (most likely a DH group under 2048 bits)",
                             "Turn off the DHE cipher suites now. The 2026-12-30 US government statement lists small and deprecated Diffie-Hellman groups among the most vulnerable, to mitigate immediately."))
        else:
            out.append(check("no-weak-dh", 2, "unknown" if dhe_any is None else "pass", "No finite-field Diffie-Hellman",
                             "could not test from this machine" if dhe_any is None else "no DHE suite accepted",
                             "Check by hand: openssl s_client -connect HOST:443 -tls1_2 -cipher kDHE"))
    else:
        out.append(check("no-weak-dh", 2, "pass" if versions["TLS 1.3"] else "unknown", "No finite-field Diffie-Hellman",
                         "TLS 1.3 only" if versions["TLS 1.3"] else "could not test", "Check by hand: openssl s_client -connect HOST:443 -tls1_2 -cipher kDHE"))

    kstatus, kdetail = key_algorithm_verdict(cert.get("key"))
    out.append(check("cert-key-algorithm", 4, kstatus, "Certificate key algorithm", kdetail + " (certificate served to this client; a host can also serve another one)",
                     "Replace this DSA or sub-2048-bit RSA certificate now: public CAs issue ECDSA P-384 and RSA 2048+ certificates."))

    pq = probe_pq(host)
    out.append(check("pq-key-exchange", 4, {True: "pass", False: "fail", None: "unknown"}[pq["pq"]],
                     "Post-quantum key exchange for visitors (X25519MLKEM768)",
                     pq["detail"] + (f" (group {pq['group']})" if pq["group"] else ""),
                     "Serve TLS with a stack that supports X25519MLKEM768: OpenSSL 3.5+, BoringSSL, Go 1.24+, recent rustls, or a CDN that already does (Cloudflare does by default). Old clients keep working; they just negotiate a classical group."))

    redirect = http_redirect(host)
    if redirect.get("open") is False:
        out.append(check("https-redirect", 2, "warn", "Plain HTTP goes to HTTPS", "port 80 closed: no plaintext is served, but nothing redirects either",
                         "Optional: answer on port 80 with a 301 to https:// so people who type the bare domain land on the site."))
    elif redirect.get("open"):
        ok = redirect["status"] in (301, 302, 307, 308) and redirect["location"].startswith("https://")
        out.append(check("https-redirect", 2, "pass" if ok else "fail", "Plain HTTP goes to HTTPS",
                         f"HTTP {redirect['status']} -> {redirect['location'] or '(no redirect)'}",
                         "Redirect every http:// request to https:// with a 301 or 308 (on Cloudflare: Always Use HTTPS)."))
    else:
        out.append(check("https-redirect", 2, "unknown", "Plain HTTP goes to HTTPS", redirect.get("error", "no answer"), "Check by hand: curl -I http://HOST/"))

    h = https_headers(host, apex)
    first = (h.get("first") or {}).get("headers", {})
    final = (h.get("final") or {}).get("headers", {})
    hsts = first.get("strict-transport-security", "")
    max_age = 0
    for part in hsts.split(";"):
        k, _, v = part.strip().partition("=")
        if k.lower() == "max-age" and v.strip().strip('"').isdigit():
            max_age = int(v.strip().strip('"'))
    if not first:
        out.append(check("hsts", 2, "unknown", "HSTS tells browsers to use only HTTPS",
                         h.get("error", "no HTTPS response"), "Check again when the host answers over HTTPS."))
    else:
        out.append(check("hsts", 2, "pass" if max_age >= 15552000 else "fail", "HSTS tells browsers to use only HTTPS",
                         hsts or "no Strict-Transport-Security header",
                         "Send Strict-Transport-Security: max-age=15552000 (6 months) or more. Add includeSubDomains only when every subdomain serves HTTPS, and preload only after that has run for a while."))
    if h.get("offsite"):
        out.append(check("offsite-redirect", 2, "info", "Redirects to another site", f"{h['offsite']} (not visited; page headers judged on the redirect)"))
    if h.get("downgrade"):
        out.append(check("no-downgrade", 2, "fail", "HTTPS never redirects back to HTTP", f"redirects to {h['downgrade']}", "Make every redirect target https://."))
    is_html = "text/html" in final.get("content-type", "")
    if final and not is_html:
        nosniff = final.get("x-content-type-options", "").lower() == "nosniff"
        out.append(check("nosniff", 3, "pass" if nosniff else "fail", "X-Content-Type-Options: nosniff",
                         final.get("x-content-type-options", "missing"), "Send X-Content-Type-Options: nosniff on every response."))
        out.append(check("page-headers", 3, "info", "CSP and framing checks skipped", f"{final.get('content-type') or 'no content type'} is not an HTML page"))
    elif final:
        nosniff = final.get("x-content-type-options", "").lower() == "nosniff"
        out.append(check("nosniff", 3, "pass" if nosniff else "fail", "X-Content-Type-Options: nosniff",
                         final.get("x-content-type-options", "missing"), "Send X-Content-Type-Options: nosniff on every response."))
        csp = final.get("content-security-policy", "")
        csp_ro = final.get("content-security-policy-report-only", "")
        fa = next((d.strip().split()[1:] for d in csp.split(";") if d.strip().lower().startswith("frame-ancestors")), None)
        broad = {"*", "https:", "http:", "https://*", "http://*"}
        framing = (fa is not None and not broad.intersection(x.lower() for x in fa)) or \
            (fa is None and final.get("x-frame-options", "").upper() in ("DENY", "SAMEORIGIN"))
        out.append(check("clickjacking", 3, "pass" if framing else "fail", "Pages cannot be framed by other sites",
                         ("frame-ancestors " + " ".join(fa)) if fa is not None else (final.get("x-frame-options") or "no X-Frame-Options / frame-ancestors"),
                         "Send Content-Security-Policy: frame-ancestors 'self' (or X-Frame-Options: DENY)."))
        out.append(check("csp", 3, "pass" if csp else ("warn" if csp_ro else "fail"), "Content-Security-Policy is enforced",
                         "enforced" if csp else ("report-only (not enforced yet)" if csp_ro else "missing"),
                         "Ship a CSP in Report-Only first, fix what it reports, then switch the header to Content-Security-Policy."))
    else:
        out.append(check("headers", 3, "unknown", "Security headers", h.get("error", "no HTTPS response"), "Check by hand: curl -sI https://HOST/"))
    behind_cf = first.get("server", "").lower() == "cloudflare" or "cf-ray" in first
    return out, cert, behind_cf


# ------------------------------------------------------------ Cloudflare


class CF:
    """The only Cloudflare client. Calls: GET /zones, /zones/{id}/settings/ssl,
    /zones/{id}/cache/origin_post_quantum_encryption, the managed-WAF entrypoint
    GET, GET /user, and the single GraphQL query TRAFFIC_Q."""

    def __init__(self, token):
        self.token = token

    def get(self, path):
        return http_json(CF_API + path, headers={"Authorization": f"Bearer {self.token}"})

    def graphql(self, query, variables):
        if not query.lstrip().startswith("query"):
            raise ValueError("read-only: only GraphQL queries are allowed")
        body = json.dumps({"query": query, "variables": variables}).encode()
        return http_json(CF_API + "/graphql", headers={"Authorization": f"Bearer {self.token}", "Content-Type": "application/json"}, data=body)


TRAFFIC_Q = """query($z:String!,$s:Time!,$e:Time!){viewer{zones(filter:{zoneTag:$z}){
 versions: httpRequestsAdaptiveGroups(limit:10,filter:{datetime_geq:$s,datetime_lt:$e,requestSource:"eyeball"},orderBy:[count_DESC]){count dimensions{clientSSLProtocol}}
 groups: httpRequestsAdaptiveGroups(limit:10,filter:{datetime_geq:$s,datetime_lt:$e,requestSource:"eyeball"},orderBy:[count_DESC]){count dimensions{clientTLSKeyExchangeGroup}}
 legacy: httpRequestsAdaptiveGroups(limit:15,filter:{datetime_geq:$s,datetime_lt:$e,requestSource:"eyeball",clientSSLProtocol_in:["TLSv1","TLSv1.1","TLSv1.2"]},orderBy:[count_DESC]){count dimensions{clientSSLProtocol clientRequestHTTPHost userAgent}}
}}}"""


def cloudflare_checks(cf, apex, hours):
    out, traffic = [], None
    try:
        zones = cf.get(f"/zones?name={urllib.parse.quote(apex)}")["result"]
    except urllib.error.HTTPError as e:
        return [check("cf-access", 0, "unknown", "Cloudflare API", f"HTTP {e.code}", "Use a token with Zone:Read, Zone Settings:Read, Analytics:Read, DNS:Read and Zone WAF:Read.")], None
    except Exception as e:
        return [check("cf-access", 0, "unknown", "Cloudflare API", str(e), "Check the token and network.")], None
    if not zones:
        return [check("cf-access", 0, "unknown", "Cloudflare API", f"the token cannot see zone {apex}", "Give the token read access to this zone.")], None
    zid = zones[0]["id"]

    def setting(name):
        try:
            return cf.get(f"/zones/{zid}/settings/{name}")["result"]["value"]
        except Exception:
            return None

    ssl_mode = setting("ssl")
    if ssl_mode is None:
        out.append(check("cf-ssl-mode", 2, "unknown", "Cloudflare encrypts and verifies the origin", "not readable", "Add Zone Settings:Read to the token."))
    else:
        status, lvl = ("pass", 2) if ssl_mode == "strict" else (("fail", 2) if ssl_mode == "full" else ("fail", 1))
        out.append(check("cf-ssl-mode", lvl, status, "Cloudflare encrypts and verifies the origin",
                         f"SSL/TLS mode: {ssl_mode}",
                         "Set SSL/TLS to Full (strict). 'Flexible' sends visitor traffic to your origin in plain HTTP; 'Full' encrypts but accepts any origin certificate."))
    try:
        pqe = cf.get(f"/zones/{zid}/cache/origin_post_quantum_encryption")["result"]["value"]
        out.append(check("cf-origin-pq", 4, {"preferred": "info", "supported": "warn"}.get(pqe, "fail"),
                         "Post-quantum between Cloudflare and your origin",
                         f"origin_pqe: {pqe}" + (" (Cloudflare offers it first; whether your origin accepts it is not visible here: run this check against the origin host itself)" if pqe == "preferred" else ""),
                         "Set 'Post-quantum to origin' to preferred (SSL/TLS > Origin Server). It only helps if the origin supports X25519MLKEM768; otherwise Cloudflare falls back."))
    except Exception:
        out.append(check("cf-origin-pq", 4, "unknown", "Post-quantum between Cloudflare and your origin", "not readable", "Add Zone Settings:Read to the token."))
    try:
        rules = cf.get(f"/zones/{zid}/rulesets/phases/http_request_firewall_managed/entrypoint")["result"].get("rules", [])
        active = [r for r in rules if r.get("action") == "execute" and r.get("enabled", True)]
        out.append(check("cf-waf-managed", 3, "pass" if active else "fail", "Cloudflare managed WAF rules are deployed",
                         f"{len(active)} managed ruleset(s) enabled" + (": " + ", ".join(filter(None, (r.get("description") for r in active))) if active else ""),
                         "Deploy the Cloudflare Managed Ruleset (Security > WAF > Managed rules). Start OWASP Core in log mode and review hits before blocking."))
    except urllib.error.HTTPError as e:
        if e.code == 404:
            out.append(check("cf-waf-managed", 3, "fail", "Cloudflare managed WAF rules are deployed", "no managed rules deployed",
                             "Deploy the Cloudflare Managed Ruleset (Security > WAF > Managed rules)."))
        else:
            out.append(check("cf-waf-managed", 3, "unknown", "Cloudflare managed WAF rules are deployed", f"HTTP {e.code}", "Add Zone WAF:Read to the token."))
    except Exception as e:
        out.append(check("cf-waf-managed", 3, "unknown", "Cloudflare managed WAF rules are deployed", str(e), ""))
    try:
        user = cf.get("/user")["result"]
        tfa = user.get("two_factor_authentication_enabled")
        out.append(check("cf-account-2fa", 1, "pass" if tfa else "fail", "Your Cloudflare login has 2FA",
                         "enabled" if tfa else "disabled",
                         "Turn on 2FA (TOTP or a security key) in My Profile > Authentication, then 'Require 2FA' for every member."))
    except Exception:
        out.append(check("cf-account-2fa", 1, "unknown", "Your Cloudflare login has 2FA", "not readable with this token (needs User Details:Read)", "Check My Profile > Authentication by hand."))

    end = dt.datetime.now(dt.timezone.utc).replace(microsecond=0)
    start = end - dt.timedelta(hours=hours)
    try:
        d = cf.graphql(TRAFFIC_Q, {"z": zid, "s": start.isoformat().replace("+00:00", "Z"), "e": end.isoformat().replace("+00:00", "Z")})
        if d.get("errors"):
            raise RuntimeError(d["errors"][0].get("message"))
        z = d["data"]["viewer"]["zones"][0]
        total = sum(g["count"] for g in z["versions"]) or 1
        traffic = {
            "hours": hours,
            "note": "only proxied (orange-cloud) hosts of the zone; DNS-only hosts are not counted",
            "tlsVersions": {g["dimensions"]["clientSSLProtocol"]: g["count"] for g in z["versions"]},
            "keyExchange": {g["dimensions"]["clientTLSKeyExchangeGroup"]: g["count"] for g in z["groups"]},
            "pqShare": round(100 * sum(g["count"] for g in z["groups"] if "MLKEM" in g["dimensions"]["clientTLSKeyExchangeGroup"]) / total, 1),
            "clientsBelowTls13": [{"count": g["count"], **g["dimensions"]} for g in z["legacy"]],
        }
    except Exception as e:
        traffic = {"error": f"traffic not readable: {e}", "fix": "Add Analytics:Read to the token. Lower plans keep less history; try --hours 24."}
    return out, traffic


# ------------------------------------------------------------- scoring


def level_of(checks):
    lvl = 0
    for n in range(1, 5):
        if any(c["level"] <= n and c["status"] == "fail" for c in checks):
            break
        if not any(c["level"] == n and c["status"] == "pass" for c in checks):
            break
        lvl = n
    return lvl


def run(hosts, hours, token):
    report = {"generatedAt": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), "readOnly": True, "hosts": [], "zones": {}}
    cf = CF(token) if token else None
    seen_zones = {}
    interceptor = tls_interceptor()
    if interceptor:
        report["tlsInterception"] = interceptor
    for host in hosts:
        host = host.strip().lower().removeprefix("https://").removeprefix("http://").split("/")[0]
        try:
            ipaddress.ip_address(host)
            sys.exit(f"{host}: give a hostname, not an IP address")
        except ValueError:
            pass
        if "." not in host or ":" in host:
            sys.exit(f"{host}: give a public hostname such as example.com")
        apex = zone_apex(host) or host
        checks, cert, behind_cf = host_checks(host, apex)
        if interceptor:
            for c in checks:
                if c["id"] in TLS_OBSERVED:
                    c.update(status="unknown", evidence=f"not observable here: a TLS-inspecting proxy ({interceptor}) answers instead of the server",
                             fix="Run the check from a machine without a TLS-inspecting proxy (your laptop off the corporate VPN, or a CI runner).")
        if apex not in seen_zones:
            seen_zones[apex] = {"checks": dns_checks(apex, apex), "cloudflare": None, "traffic": None}
        if apex != host:
            checks += [c for c in dns_checks(host, apex) if c["id"] in ("dnssec", "caa")]
            checks += [dict(c) for c in seen_zones[apex]["checks"] if c["id"] == "email-spoofing"]
        else:
            checks += [dict(c) for c in seen_zones[apex]["checks"]]
        if behind_cf and cf and seen_zones[apex]["cloudflare"] is None:
            seen_zones[apex]["cloudflare"], seen_zones[apex]["traffic"] = cloudflare_checks(cf, apex, hours)
        if behind_cf and seen_zones[apex]["cloudflare"]:
            checks += [dict(c) for c in seen_zones[apex]["cloudflare"]]
        lvl = None if interceptor else level_of(checks)
        blocking = sorted((c for c in checks if c["status"] == "fail"), key=lambda c: c["level"])
        report["hosts"].append({
            "host": host,
            "zone": apex,
            "behindCloudflare": bool(behind_cf),
            "cloudflareApi": bool(behind_cf and cf),
            "level": lvl,
            "levelName": LEVELS[lvl] if lvl is not None else "not determined (TLS interception)",
            "nextLevel": lvl + 1 if lvl is not None and lvl < 4 else None,
            "toReachNextLevel": [c["id"] for c in blocking if lvl is not None and c["level"] <= lvl + 1],
            "checks": checks,
        })
    for apex, z in seen_zones.items():
        if z["traffic"]:
            report["zones"][apex] = {"traffic": z["traffic"]}
    levels = [h["level"] for h in report["hosts"]]
    report["overallLevel"] = None if interceptor or not levels else min(levels)
    report["overallLevelName"] = LEVELS[report["overallLevel"]] if report["overallLevel"] is not None else "not determined"
    return report


ICON = {"pass": "OK  ", "fail": "FAIL", "warn": "WARN", "unknown": "??  ", "info": "info"}


def print_text(report):
    if report.get("tlsInterception"):
        print(f"WARNING: a TLS-inspecting proxy ({report['tlsInterception']}) sits between this machine and the internet.\n"
              "Certificate, TLS version and post-quantum results are marked unknown. Run from another machine for those.\n")
    lv = report["overallLevel"]
    print(f"Overall: level {lv if lv is not None else '?'}/4 - {report['overallLevelName']}\n")
    for h in report["hosts"]:
        cf = " (Cloudflare" + (", API read" if h["cloudflareApi"] else ", no API token") + ")" if h["behindCloudflare"] else ""
        print(f"== {h['host']}{cf}: level {h['level'] if h['level'] is not None else '?'}/4 - {h['levelName']}")
        for c in sorted(h["checks"], key=lambda c: (c["level"], c["id"])):
            print(f"  [{ICON[c['status']]}] L{c['level']} {c['title']}: {c['evidence']}")
            if c["fix"]:
                print(f"         -> {c['fix']}")
        print()
    for apex, z in report["zones"].items():
        t = z["traffic"]
        print(f"== Traffic for zone {apex}")
        if "error" in t:
            print(f"  {t['error']}\n")
            continue
        print(f"  last {t['hours']} h, {t['note']}")
        print(f"  TLS versions: {t['tlsVersions']}")
        print(f"  Key exchange: {t['keyExchange']} (post-quantum {t['pqShare']}%)")
        if t["clientsBelowTls13"]:
            print("  Clients that would break if you required TLS 1.3:")
            for c in t["clientsBelowTls13"]:
                print(f"    {c['count']:>7}  {c['clientSSLProtocol']:<8} {c['clientRequestHTTPHost']:<28} {c['userAgent'][:70]}")
        print()


def main():
    ap = argparse.ArgumentParser(description="Read-only post-quantum cryptography check for your public hosts.")
    ap.add_argument("hosts", nargs="+", help="hostnames you operate, e.g. example.com www.example.com")
    ap.add_argument("--json", action="store_true", help="print the full report as JSON")
    ap.add_argument("--hours", type=int, default=24, help="Cloudflare traffic window (default 24)")
    args = ap.parse_args()
    report = run(args.hosts, max(1, min(args.hours, 168)), os.environ.get("CLOUDFLARE_API_TOKEN"))
    if args.json:
        json.dump(report, sys.stdout, indent=2)
        print()
    else:
        print_text(report)


if __name__ == "__main__":
    main()
