import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Module from "node:module";
import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";

// Bundle the browser-only helper without importing DOM types into the Node project.
const m: any = new Module("offline-customer-session.cjs");
m._compile(transformSync(readFileSync(new URL("../../../image-gen/src/draftSession.ts", import.meta.url), "utf8"),
  { loader: "ts", format: "cjs" }).code, "offline-customer-session.cjs");
const { readDraftRef, persistDraftRef, CUSTOMER_DRAFT_KEY, DEV_DRAFT_KEY } = m.exports;

const store = () => {
  const map = new Map<string, string>();
  return { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => map.set(key, value) };
};
let local: ReturnType<typeof store>, session: ReturnType<typeof store>, history: { replaceState: ReturnType<typeof vi.fn> };
beforeEach(() => {
  local = store(); session = store(); history = { replaceState: vi.fn() };
  vi.stubGlobal("window", { localStorage: local, sessionStorage: session, history,
    location: { pathname: "/image-gen/customer/start" } });
});
afterEach(() => vi.unstubAllGlobals());
describe("customer route session isolation", () => {
  it("always starts fresh despite existing customer and developer drafts", () => {
    local.setItem(DEV_DRAFT_KEY, JSON.stringify({ id: "developer", token: "offline" }));
    session.setItem(CUSTOMER_DRAFT_KEY, JSON.stringify({ id: "prior-customer", token: "offline" }));
    expect(readDraftRef(true, true)).toBeNull();
    expect(readDraftRef(false)).toEqual({ id: "developer", token: "offline" });
    expect(readDraftRef(true)).toEqual({ id: "prior-customer", token: "offline" });
  });
  it("persists a customer selection independently and resumes only the current tab", () => {
    const dev = JSON.stringify({ id: "developer", token: "offline" });
    local.setItem(DEV_DRAFT_KEY, dev);
    persistDraftRef(true, { id: "new-customer", token: "offline" });
    expect(local.getItem(DEV_DRAFT_KEY)).toBe(dev);
    expect(readDraftRef(true)).toEqual({ id: "new-customer", token: "offline" });
    expect(history.replaceState).toHaveBeenCalledWith(null, "", "/image-gen/customer");
  });
  it("leaves developer route storage and navigation unchanged", () => {
    persistDraftRef(false, { id: "developer", token: "offline" });
    expect(readDraftRef(false)).toEqual({ id: "developer", token: "offline" });
    expect(session.getItem(CUSTOMER_DRAFT_KEY)).toBeNull(); expect(history.replaceState).not.toHaveBeenCalled();
  });
});