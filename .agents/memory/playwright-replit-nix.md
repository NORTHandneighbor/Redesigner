---
name: Playwright on Replit Nix
description: Reliable Chromium selection for Playwright browser tests in this Replit workspace.
---

Use the Nix-provided Chromium executable for Playwright instead of relying on Playwright's downloaded headless browser.

**Why:** Playwright's downloaded Chromium binaries can fail at launch in this NixOS environment because ordinary Linux shared libraries are not linked where the binary expects them.

**How to apply:** Declare Chromium as a Replit system dependency and configure Playwright to discover that executable, while allowing an environment-variable override for other CI environments.