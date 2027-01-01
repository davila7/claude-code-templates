---
name: ml-dsa-signatures
description: Guide for writing and reviewing code that signs and verifies data with ML-DSA (FIPS 204), the NIST post-quantum signature standard, using the crypto built into Node.js. Covers parameter choice, context strings, JWS with AKP keys (RFC 9964), size limits, refusal tests and migration from Ed25519, ECDSA or RSA. Use when the user asks to add post-quantum signatures, "sign this with ML-DSA", replace Ed25519 or ECDSA signatures, or review ML-DSA verification code. Not for TLS or website checks. Instructions and code examples only, no scripts.
---

# Post-Quantum Signatures (ML-DSA)

A large quantum computer could forge RSA, ECDSA, and Ed25519 signatures. ML-DSA is the NIST standard designed to resist that. Most bugs in ML-DSA code are not in the math. They are in what the verifier accepts.

## When to Use

- Adding ML-DSA signatures to records, webhooks, tokens, audit logs, or receipts
- Reviewing code that verifies ML-DSA signatures or loads ML-DSA keys
- Signing data that people will still rely on in 10 years or more
- Planning a move away from Ed25519, ECDSA, or RSA signatures

ML-DSA only signs. It does not encrypt. To check a website's TLS, certificate and post-quantum key exchange, use the [`post-quantum-cryptography-check`](https://github.com/davila7/claude-code-templates/tree/main/cli-tool/components/skills/security/post-quantum-cryptography-check) skill.

## How It Works

### Choose a parameter set

| Algorithm | Public key | Signature | NIST category | Use for |
|-----------|-----------:|----------:|---------------|---------|
| Ed25519 (for comparison) | 32 bytes | 64 bytes | none | not post-quantum |
| ML-DSA-44 | 1,312 bytes | 2,420 bytes | 2 | short-lived tokens, tight size limits |
| ML-DSA-65 | 1,952 bytes | 3,309 bytes | 3 | default for stored records and receipts |
| ML-DSA-87 | 2,592 bytes | 4,627 bytes | 5 | when a policy requires it |

If a protocol already names one, use that one. Do not choose per message.

### Know what is signed

- Sign the full message. Plain ML-DSA hashes internally. HashML-DSA is a different algorithm and does not verify as ML-DSA.
- ML-DSA takes an optional context string of up to 255 bytes. Signer and verifier must use the same one. In your own format, a fixed context such as `example.com/audit-log/v1` stops a signature from being reused elsewhere. JWS (RFC 9964) requires an empty context.
- Two signatures over the same message usually differ, because signing adds randomness by default. Never use a signature as an ID or a cache key.

### Runtime support

Node.js has ML-DSA in `node:crypto` from version 24.6, and the context option from 24.8, when it is built with OpenSSL 3.5 or later. No package is needed. Fail at startup if the runtime lacks it. Never fall back to a weaker algorithm.

## Examples

### Create keys

```javascript
import { generateKeyPairSync } from 'node:crypto';

const { publicKey, privateKey } = generateKeyPairSync('ml-dsa-65');

// Keep in a secret manager, never in the repo or in logs
const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' });

// Safe to publish: { kty: 'AKP', alg: 'ML-DSA-65', pub: '...' }
const publicJwk = publicKey.export({ format: 'jwk' });
```

### Sign and verify a record in your own format

```javascript
import { sign, verify } from 'node:crypto';

const CONTEXT = Buffer.from('example.com/audit-log/v1');

export function signRecord(bytes, privateKey) {
  return sign(null, bytes, { key: privateKey, context: CONTEXT });
}

export function verifyRecord(bytes, signature, publicKey) {
  if (publicKey.asymmetricKeyType !== 'ml-dsa-65') return false;
  return verify(null, bytes, { key: publicKey, context: CONTEXT }, signature);
}
```

Verify the exact bytes that arrived. Parse them afterwards. Parsing and serializing again can change the bytes.

### Sign and verify a JWS

Use this when the data travels as a token, or when other software has to read it.

```javascript
import { createPublicKey, sign, verify } from 'node:crypto';

const ALG = 'ML-DSA-65';
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

export function signJws(payload, privateKey, kid) {
  const input = `${encode({ alg: ALG, kid })}.${encode(payload)}`;
  return `${input}.${sign(null, Buffer.from(input), privateKey).toString('base64url')}`;
}

// trustedKeys: Map of kid -> public JWK, from your config and not from the token
export function verifyJws(token, trustedKeys) {
  const parts = String(token).split('.');
  if (parts.length !== 3) throw new Error('not a compact JWS');

  const [header, payload, signature] = parts.map((part) => {
    const bytes = Buffer.from(part, 'base64url');
    // Buffer skips invalid characters, so compare with the input
    if (bytes.toString('base64url') !== part) throw new Error('invalid base64url');
    return bytes;
  });

  const { alg, kid, crit } = JSON.parse(header.toString('utf8'));
  if (alg !== ALG) throw new Error('unexpected algorithm');
  if (crit !== undefined) throw new Error('unsupported critical header');

  const jwk = trustedKeys.get(kid);
  if (!jwk) throw new Error('unknown key');
  if (jwk.kty !== 'AKP' || jwk.alg !== ALG || 'priv' in jwk) {
    throw new Error('unexpected key');
  }

  const key = createPublicKey({ key: jwk, format: 'jwk' });
  if (!verify(null, Buffer.from(`${parts[0]}.${parts[1]}`), key, signature)) {
    throw new Error('invalid signature');
  }
  return JSON.parse(payload.toString('utf8'));
}
```

This example refuses unknown critical headers and ignores a `jwk` header. If your format allows one, compare it with the key you trust, and refuse it when it differs or contains `priv`.

A valid signature only says who signed. The caller still has to check what was signed: expiry, audience, amount, and whether this record was used before.

### Test the refusals

A verifier that returns `true` for everything passes a happy-path test. Cover the bad cases too.

```javascript
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { signJws, verifyJws } from './jws.mjs';

const a = generateKeyPairSync('ml-dsa-65');
const b = generateKeyPairSync('ml-dsa-65');
const small = generateKeyPairSync('ml-dsa-44');
const jwk = (pair) => pair.publicKey.export({ format: 'jwk' });
const keys = new Map([['key-1', jwk(a)]]);

const token = signJws({ order: 7 }, a.privateKey, 'key-1');
const [header, , signature] = token.split('.');
const changed = Buffer.from('{"order":8}').toString('base64url');
const none = Buffer.from('{"alg":"none","kid":"key-1"}').toString('base64url');

assert.deepEqual(verifyJws(token, keys), { order: 7 });

const refused = [
  `${header}.${changed}.${signature}`, // changed payload
  `${none}.${changed}.`, // no signature
  token.slice(0, -4), // short signature
  `${token}=`, // second spelling of the same token
  signJws({ order: 7 }, b.privateKey, 'key-1'), // someone else's key
  signJws({ order: 7 }, a.privateKey, 'key-2'), // unknown key id
  signJws({ order: 7 }, small.privateKey, 'key-1'), // ML-DSA-44 labeled as 65
];
for (const bad of refused) assert.throws(() => verifyJws(bad, keys));

const wrongType = new Map([['key-1', jwk(small)]]);
assert.throws(() => verifyJws(token, wrongType), /unexpected key/);
```

## Migrating Existing Signatures

1. **Measure sizes first.** An ML-DSA-65 signature is about 4.4 KB in base64url. Many servers reject headers above 8 KB, and browsers limit a cookie to about 4 KB. Check database columns, QR codes, and queue limits as well.
2. **Publish the new public key** next to the old one, with a new key id.
3. **Send both signatures** while verifiers are updated.
4. **Require ML-DSA** from every signer that has an ML-DSA key. If either signature is enough, an attacker who breaks the old one ignores the new one.
5. **Retire the old key.** Old records keep only the old protection. Sign the important ones again, or add a timestamp signed with ML-DSA, while the old algorithm still holds.

## Anti-Patterns

| Do not | Do instead |
|--------|------------|
| Pick the algorithm from the token's `alg` | Pin one algorithm and compare |
| Trust a `jwk` found inside the token | Look the key up by `kid` in your own list |
| Accept "Ed25519 or ML-DSA" after migrating | Require ML-DSA once the signer has a key |
| Hash first and sign the digest | Sign the full message |
| Parse, change, or re-serialize before verifying | Verify the bytes that arrived |
| Ignore the return value of `verify` | Stop when it is `false` |
| Write your own ML-DSA | Use the platform's crypto library |
| Call a system "quantum-proof" because one part uses ML-DSA | Name the part that uses it |

## Review Checklist

- [ ] The algorithm, key type, and context are fixed in code
- [ ] Keys come from a trusted source, and private key material is refused in a public key
- [ ] Changed data, wrong key, wrong length, and wrong algorithm are all tested
- [ ] Private keys are not in the repo, logs, or error messages
- [ ] Every limit on the path fits the larger signature
- [ ] The runtime is checked at startup, with no weaker fallback

## References

- [FIPS 204](https://doi.org/10.6028/NIST.FIPS.204): the ML-DSA standard
- [RFC 9964](https://www.rfc-editor.org/rfc/rfc9964.html): ML-DSA for JOSE and COSE, with the `AKP` key type
- [Node.js crypto](https://nodejs.org/api/crypto.html): supported key types and versions
- Optional: [ML-DSA-65 JWS test vectors](https://github.com/pq402/pq402/tree/main/spec/x402-jws) from PQ402, a beta project without a security audit
