import { beforeEach, describe, expect, it, vi } from "vitest";
import express, { type Response } from "express";
import request from "supertest";

const mockDbSelect = vi.hoisted(() => vi.fn());
const mockDbTransaction = vi.hoisted(() => vi.fn());
const mockTxUpdate = vi.hoisted(() => vi.fn());
const mockTxUpdateSet = vi.hoisted(() => vi.fn());
const mockTxInsert = vi.hoisted(() => vi.fn());
const mockTxInsertValues = vi.hoisted(() => vi.fn());
const mockLimiterCheck = vi.hoisted(() => vi.fn());
const mockSendPasswordResetEmail = vi.hoisted(() => vi.fn());
const mockSendEmailWithRetry = vi.hoisted(() => vi.fn());
const mockBcryptHash = vi.hoisted(() => vi.fn());
const mockTables = vi.hoisted(() => ({
  usersTable: {
    id: "users.id",
    email: "users.email",
    passwordHash: "users.passwordHash",
    authVersion: "users.authVersion",
    updatedAt: "users.updatedAt",
  },
  passwordResetTokensTable: {
    id: "passwordResetTokens.id",
    userId: "passwordResetTokens.userId",
    tokenHash: "passwordResetTokens.tokenHash",
    expiresAt: "passwordResetTokens.expiresAt",
    usedAt: "passwordResetTokens.usedAt",
    createdAt: "passwordResetTokens.createdAt",
  },
}));

vi.mock("@workspace/db", () => ({
  db: {
    select: mockDbSelect,
    transaction: mockDbTransaction,
  },
  usersTable: mockTables.usersTable,
  passwordResetTokensTable: mockTables.passwordResetTokensTable,
}));

vi.mock("drizzle-orm", () => ({
  and: vi.fn((...conditions: unknown[]) => ({ conditions })),
  eq: vi.fn((column: unknown, value: unknown) => ({ column, value, kind: "eq" })),
  gt: vi.fn((column: unknown, value: unknown) => ({ column, value, kind: "gt" })),
  isNull: vi.fn((column: unknown) => ({ column, kind: "isNull" })),
  sql: vi.fn((strings: TemplateStringsArray, ...values: unknown[]) => ({ strings, values })),
}));

vi.mock("../lib/rateLimit.js", () => ({
  createRateLimiter: vi.fn(() => ({ check: mockLimiterCheck })),
  sendRateLimited: vi.fn((res: Response, message: string, retryAfterSec: number) => {
    res.setHeader("Retry-After", String(retryAfterSec));
    res.status(429).json({ error: message, retryAfterSec });
  }),
}));

vi.mock("../lib/email.js", () => ({
  sendPasswordResetEmail: mockSendPasswordResetEmail,
  sendEmailWithRetry: mockSendEmailWithRetry,
}));

vi.mock("bcryptjs", () => ({
  default: {
    hash: mockBcryptHash,
  },
}));

import passwordResetRouter from "./passwordReset.js";

const TOKEN = "A".repeat(43);
const USER = { id: "00000000-0000-4000-8000-000000000001", email: "person@example.com" };
const ACTIVE_TOKEN = {
  id: "00000000-0000-4000-8000-000000000002",
  userId: USER.id,
};

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(passwordResetRouter);
  return app;
}

function selectRows(...rows: unknown[][]) {
  for (const result of rows) {
    mockDbSelect.mockReturnValueOnce({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          limit: vi.fn().mockResolvedValue(result),
        }),
      }),
    });
  }
}

function setupTransaction(updateReturns: Array<unknown[] | undefined> = []) {
  mockTxUpdate.mockImplementation(() => ({
    set: mockTxUpdateSet.mockImplementation(() => ({
      where: vi.fn().mockImplementation(() => {
        const returningRows = updateReturns.shift();
        if (returningRows === undefined) return Promise.resolve();
        return {
          returning: vi.fn().mockResolvedValue(returningRows),
        };
      }),
    })),
  }));
  mockTxInsert.mockReturnValue({
    values: mockTxInsertValues.mockResolvedValue(undefined),
  });
  mockDbTransaction.mockImplementation(async (callback) =>
    callback({ update: mockTxUpdate, insert: mockTxInsert }),
  );
}

describe("password reset routes", () => {
  beforeEach(() => {
    mockDbSelect.mockReset();
    mockDbTransaction.mockReset();
    mockTxUpdate.mockReset();
    mockTxUpdateSet.mockReset();
    mockTxInsert.mockReset();
    mockTxInsertValues.mockReset();
    mockLimiterCheck.mockReset();
    mockSendPasswordResetEmail.mockReset();
    mockSendEmailWithRetry.mockReset();
    mockBcryptHash.mockReset();
    mockLimiterCheck.mockResolvedValue({ ok: true });
    mockSendPasswordResetEmail.mockResolvedValue(undefined);
    mockSendEmailWithRetry.mockImplementation(async (send: () => Promise<void>) => send());
    mockBcryptHash.mockResolvedValue("new-password-hash");
    setupTransaction();
  });

  it("returns the same accepted response whether or not an account exists", async () => {
    selectRows([USER], []);
    const app = buildApp();

    const existing = await request(app)
      .post("/auth/password-reset/request")
      .send({ email: " Person@Example.com " });
    const missing = await request(app)
      .post("/auth/password-reset/request")
      .send({ email: "missing@example.com" });

    expect(existing.status).toBe(202);
    expect(missing.status).toBe(202);
    expect(existing.body).toEqual(missing.body);
    expect(existing.body.message).toContain("If an account exists");
    await vi.waitFor(() => expect(mockSendPasswordResetEmail).toHaveBeenCalledTimes(1));
    expect(mockSendPasswordResetEmail).toHaveBeenCalledWith(
      expect.objectContaining({ toEmail: USER.email }),
    );
  });

  it("stores only the reset-token hash", async () => {
    selectRows([USER]);
    setupTransaction();

    const response = await request(buildApp())
      .post("/auth/password-reset/request")
      .send({ email: USER.email });

    expect(response.status).toBe(202);
    await vi.waitFor(() => expect(mockTxInsertValues).toHaveBeenCalledTimes(1));
    const emailedToken = mockSendPasswordResetEmail.mock.calls[0][0].token as string;
    const persisted = mockTxInsertValues.mock.calls[0][0];
    expect(emailedToken).toHaveLength(43);
    expect(persisted.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(persisted.tokenHash).not.toBe(emailedToken);
    expect(JSON.stringify(persisted)).not.toContain(emailedToken);
  });

  it("rate-limits reset requests before looking up an account", async () => {
    mockLimiterCheck.mockResolvedValueOnce({ ok: false, retryAfterSec: 90 });

    const response = await request(buildApp())
      .post("/auth/password-reset/request")
      .send({ email: USER.email });

    expect(response.status).toBe(429);
    expect(response.headers["retry-after"]).toBe("90");
    expect(mockDbSelect).not.toHaveBeenCalled();
    expect(mockSendPasswordResetEmail).not.toHaveBeenCalled();
  });

  it("shows the reset form only for an active credential", async () => {
    selectRows([ACTIVE_TOKEN]);

    const valid = await request(buildApp()).get(`/auth/reset-password?token=${TOKEN}`);
    const malformed = await request(buildApp()).get("/auth/reset-password?token=not-a-token");

    expect(valid.status).toBe(200);
    expect(valid.text).toContain("Choose a new password");
    expect(valid.text).toContain(`value="${TOKEN}"`);
    expect(valid.headers["cache-control"]).toBe("no-store");
    expect(valid.headers["referrer-policy"]).toBe("no-referrer");
    expect(malformed.status).toBe(400);
    expect(malformed.text).toContain("Link expired or invalid");
  });

  it("atomically consumes the credential, changes the password, and revokes other links", async () => {
    selectRows([ACTIVE_TOKEN]);
    setupTransaction([[{ userId: USER.id }], [{ id: USER.id }], undefined]);

    const response = await request(buildApp())
      .post("/auth/reset-password")
      .type("form")
      .send({ token: TOKEN, password: "new-password", confirmPassword: "new-password" });

    expect(response.status).toBe(200);
    expect(response.text).toContain("Password updated");
    expect(mockBcryptHash).toHaveBeenCalledWith("new-password", 12);
    expect(mockTxUpdate).toHaveBeenCalledTimes(3);
    expect(
      mockTxUpdateSet.mock.calls.some(
        ([values]) => typeof values === "object" && values !== null && "authVersion" in values,
      ),
    ).toBe(true);
  });

  it("rejects an expired or already-used credential without changing the password", async () => {
    selectRows([]);

    const response = await request(buildApp())
      .post("/auth/reset-password")
      .type("form")
      .send({ token: TOKEN, password: "new-password", confirmPassword: "new-password" });

    expect(response.status).toBe(400);
    expect(response.text).toContain("Link expired or invalid");
    expect(mockBcryptHash).not.toHaveBeenCalled();
    expect(mockDbTransaction).not.toHaveBeenCalled();
  });

  it("lets only one concurrent consumer pass the conditional update", async () => {
    selectRows([ACTIVE_TOKEN]);
    setupTransaction([[]]);

    const response = await request(buildApp())
      .post("/auth/reset-password")
      .type("form")
      .send({ token: TOKEN, password: "new-password", confirmPassword: "new-password" });

    expect(response.status).toBe(400);
    expect(response.text).toContain("Link already used");
    expect(mockTxUpdate).toHaveBeenCalledTimes(1);
  });
});