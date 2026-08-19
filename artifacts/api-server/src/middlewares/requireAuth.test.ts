import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

const mockVerifyToken = vi.hoisted(() => vi.fn());
const mockDbSelect = vi.hoisted(() => vi.fn());

vi.mock("../lib/auth.js", () => ({
  verifyToken: mockVerifyToken,
}));

vi.mock("@workspace/db", () => ({
  db: {
    select: mockDbSelect,
  },
  usersTable: {
    id: "users.id",
    authVersion: "users.authVersion",
  },
}));

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((_column: unknown, value: unknown) => value),
}));

import { requireAuth } from "./requireAuth.js";

function buildApp() {
  const app = express();
  app.get("/private", requireAuth, (req, res) => {
    res.json({ userId: req.user?.sub });
  });
  return app;
}

function returnAccount(rows: Array<{ authVersion: number }>) {
  mockDbSelect.mockReturnValue({
    from: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({
        limit: vi.fn().mockResolvedValue(rows),
      }),
    }),
  });
}

describe("requireAuth credential version", () => {
  beforeEach(() => {
    mockVerifyToken.mockReset();
    mockDbSelect.mockReset();
  });

  it("accepts a token whose credential version matches the account", async () => {
    mockVerifyToken.mockReturnValue({
      sub: "user-1",
      email: "person@example.com",
      authVersion: 3,
    });
    returnAccount([{ authVersion: 3 }]);

    const response = await request(buildApp())
      .get("/private")
      .set("Authorization", "Bearer current-token");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ userId: "user-1" });
  });

  it("keeps legacy tokens valid until the account password changes", async () => {
    mockVerifyToken.mockReturnValue({
      sub: "user-1",
      email: "person@example.com",
    });
    returnAccount([{ authVersion: 0 }]);

    const response = await request(buildApp())
      .get("/private")
      .set("Authorization", "Bearer legacy-token");

    expect(response.status).toBe(200);
  });

  it("rejects a token issued before the password reset", async () => {
    mockVerifyToken.mockReturnValue({
      sub: "user-1",
      email: "person@example.com",
      authVersion: 0,
    });
    returnAccount([{ authVersion: 1 }]);

    const response = await request(buildApp())
      .get("/private")
      .set("Authorization", "Bearer compromised-token");

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "Invalid or expired token" });
  });

  it("rejects a token for a deleted account", async () => {
    mockVerifyToken.mockReturnValue({
      sub: "deleted-user",
      email: "person@example.com",
      authVersion: 0,
    });
    returnAccount([]);

    const response = await request(buildApp())
      .get("/private")
      .set("Authorization", "Bearer orphaned-token");

    expect(response.status).toBe(401);
  });
});