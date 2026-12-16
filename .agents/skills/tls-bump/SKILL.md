---
name: tls-bump
description: Move the Chrome fingerprint the bot reads faceit.com with, and the pinned TLS library behind it. Use when faceit.com keeps answering with a Cloudflare challenge (the log says "Cloudflare challenge"), or when bumping node-tls-client.
---

# Bump the Chrome profile and TLS library

Read **Rating and swing** and **The TLS library and the image** in `docs/faceit.md` first. Three
values move together, and a mismatch fails silently: an unknown profile name falls back to a default
fingerprint, which is exactly what Cloudflare challenges.

| Value | Where |
|---|---|
| `CHROME` (the profile's major version) | `src/adapters/faceit.ts` |
| `TLS_CLIENT_VERSION` and `TLS_CLIENT_SHA256` | `Dockerfile` |
| `node-tls-client` | `package.json`, only if its enum lacks the profile |

1. **Pick the profile.** Find the newest `chrome_<N>` in the TLS library's
   `profiles/internal_browser_profiles.go` at the release you will pin (bogdanfinn/tls-client on
   GitHub). Confirm `node-tls-client`'s `ClientIdentifier` enum has `chrome_<N>` too; if not, bump
   the npm package first.
2. **Set `CHROME = <N>`.** `sec-ch-ua` and the user agent are computed from it — don't hand-edit them.
3. **Pin the library.** Set `TLS_CLIENT_VERSION` to that release, then put the sha256 of its
   `tls-client-linux-ubuntu-amd64-<version>.so` asset in `TLS_CLIENT_SHA256`: download the file and
   run `shasum -a 256` on it. Never copy a checksum from anywhere else.
4. **Check locally:** `npm run typecheck` (fails if the npm enum lacks the profile) and `npm test`.
5. **Let CI prove the image.** The image build fails on a wrong checksum; the image smoke then fails
   if the baked library lacks the profile's name, or if the bot downloaded a library of its own.
6. **Release** with the `release` skill as a `patch`. After the deploy, the next poll should post
   with figures and no `Cloudflare challenge` in the log.
