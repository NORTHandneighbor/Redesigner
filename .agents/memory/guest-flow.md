---
name: Guest "Design My Space" flow
description: How unauthenticated mobile users get real AI redesigns via the public image-gen endpoints, and the token rule protecting restyle.
---

# Guest flow (mobile) + restyle authorization

- Mobile welcome screen's primary button ("Design My Space") skips registration: guest uploads via public POST /api/image-gen/upload, then designs screen calls public restyleRoom with the upload's token. Results live only in local state (signed URLs, ~15 min TTL); a signup prompt overlay appears after generation and on Save attempts.
- **Rule:** POST /api/image-gen/restyle requires `sourceToken` — the HMAC token issued by the upload endpoint for that exact storageKey (signature-only check via isShopTokenForKey, so rehydrated tokens still pass).
- **Why:** the endpoint is public and triggers paid Replicate generation; without the token anyone could restyle arbitrary private storage keys.
- **How to apply:** any new client of /restyle (web or mobile) must keep the upload token alongside the storageKey and send it as `sourceToken`. Guest restyles must run serially (Replicate burst limit 1).
- Native uploads: append the RN `{uri,name,type}` FormData descriptor directly — do NOT fetch(file://).blob() on native; some URIs can't be fetched as blobs.
- Object-storage sidecar URL signing can 500 transiently for minutes; retry before assuming code is broken.
