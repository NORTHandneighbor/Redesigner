---
name: Native image-download DNS pinning
description: Node's family auto-selection can change the callback contract of a pinned DNS lookup.
---

Pinned native HTTP(S) lookups must support the array callback for `options.all` as well as the single-address callback; explicitly decide whether to permit family auto-selection.

**Why:** This workspace's Node runtime enables family auto-selection by default. A custom lookup returning only an address string can therefore fail with an invalid-IP error even when the vetted public address is valid, incorrectly making every image readback fail.

**How to apply:** Preserve the original hostname/SNI and signed query while pinning vetted public addresses. Exercise both lookup callback forms with offline native-request tests, not only an injected high-level fetch. Cancel rejected response streams before clearing their timeout.