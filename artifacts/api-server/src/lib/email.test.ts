import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockSendMail = vi.hoisted(() => vi.fn());

vi.mock("nodemailer", () => ({
  default: {
    createTransport: vi.fn(() => ({
      sendMail: mockSendMail,
    })),
  },
}));

import { sendPasswordResetEmail } from "./email.js";

describe("sendPasswordResetEmail", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    mockSendMail.mockReset();
    mockSendMail.mockResolvedValue({ messageId: "test-message" });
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
    expect(mockSendMail).not.toHaveBeenCalled();
  });

  it("puts the one-time token only in an HTTPS reset URL", async () => {
    process.env.APP_BASE_URL = "https://accounts.example.com/";
    const token = "A".repeat(43);

    await sendPasswordResetEmail({ toEmail: "person@example.com", token });

    expect(mockSendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "person@example.com",
        text: expect.stringContaining(
          `https://accounts.example.com/api/auth/reset-password?token=${token}`,
        ),
        html: expect.stringContaining(
          `https://accounts.example.com/api/auth/reset-password?token=${token}`,
        ),
      }),
    );
  });
});