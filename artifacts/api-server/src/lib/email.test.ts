import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockProxy = vi.hoisted(() => vi.fn());

vi.mock("@replit/connectors-sdk", () => ({
  ReplitConnectors: class {
    proxy = mockProxy;
  },
}));

import { sendPasswordResetEmail } from "./email.js";

describe("sendPasswordResetEmail", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    mockProxy.mockReset();
    mockProxy.mockResolvedValue(new Response(JSON.stringify({ id: "test-message" }), { status: 200 }));
    delete process.env.REPLIT_DEV_DOMAIN;
    process.env.NODE_ENV = "production";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("rejects an insecure production reset origin", async () => {
    process.env.APP_BASE_URL = "http://accounts.example.com";

    await expect(
      sendPasswordResetEmail({ toEmail: "person@example.com", token: "A".repeat(43) }),
    ).rejects.toThrow("require an HTTPS APP_BASE_URL");
    expect(mockProxy).not.toHaveBeenCalled();
  });

  it("puts the one-time token only in an HTTPS reset URL", async () => {
    process.env.APP_BASE_URL = "https://accounts.example.com/";
    const token = "A".repeat(43);

    await sendPasswordResetEmail({ toEmail: "person@example.com", token });

    expect(mockProxy).toHaveBeenCalledWith(
      "resend",
      "/emails",
      expect.objectContaining({
        method: "POST",
        body: expect.objectContaining({
          from: "North + Neighbor <noreply@northandneighbor.com>",
          to: ["person@example.com"],
          text: expect.stringContaining(
            `https://accounts.example.com/api/auth/reset-password?token=${token}`,
          ),
          html: expect.stringContaining(
            `https://accounts.example.com/api/auth/reset-password?token=${token}`,
          ),
        }),
      }),
    );
  });

  it("surfaces a Resend delivery failure instead of logging a fake message", async () => {
    process.env.APP_BASE_URL = "https://accounts.example.com/";
    mockProxy.mockResolvedValue(
      new Response(JSON.stringify({ message: "The sender domain is not verified." }), { status: 403 }),
    );

    await expect(
      sendPasswordResetEmail({ toEmail: "person@example.com", token: "A".repeat(43) }),
    ).rejects.toThrow("Resend rejected email delivery (HTTP 403): The sender domain is not verified.");
  });
});