---
name: Playwright on Replit Nix
description: Reliable Chromium selection for Playwright browser tests in this Replit workspace.
---

Use the Nix-provided Chromium executable for Playwright instead of relying on Playwright's downloaded headless browser.

**Why:** Playwright's downloaded Chromium binaries can fail at launch in this NixOS environment because ordinary Linux shared libraries are not linked where the binary expects them.

**How to apply:** Declare Chromium as a Replit system dependency and configure Playwright to discover that executable, while allowing an environment-variable override for other CI environments.

Install controlled API fixtures at browser-context scope before navigation,
and block unexpected catalog mutations or provider calls.

**Why:** Page-only interception during catalog verification allowed harmless
unauthorized live GETs before the broader fixture routes were installed. In
this project, neighboring APIs can mutate real records or start paid rendering.

**How to apply:** Establish the context routes before creating/loading the test
page. Use real endpoints only for explicitly read-only checks; intercept every
mutation/import/upload used by fixture journeys and fail unexpected writes.