import { createHash, randomBytes } from "node:crypto";
import { Router, type IRouter, type Response } from "express";
import bcrypt from "bcryptjs";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { db, passwordResetTokensTable, usersTable } from "@workspace/db";
import { RequestPasswordResetBody, ResetPasswordBody } from "@workspace/api-zod";
import { sendEmailWithRetry, sendPasswordResetEmail } from "../lib/email.js";
import { createRateLimiter, sendRateLimited } from "../lib/rateLimit.js";

const router: IRouter = Router();

const RESET_EXPIRY_MS = 60 * 60 * 1_000;
const GENERIC_RESPONSE = {
  message: "If an account exists for that email, we’ll send a password reset link.",
};
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const resetIpLimiter = createRateLimiter({
  scope: "password-reset-ip",
  limit: 5,
  windowMs: 15 * 60 * 1_000,
});
const resetEmailLimiter = createRateLimiter({
  scope: "password-reset-email",
  limit: 3,
  windowMs: 60 * 60 * 1_000,
});

function hashResetToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function isWellFormedToken(token: unknown): token is string {
  return typeof token === "string" && TOKEN_PATTERN.test(token);
}

async function findActiveToken(token: string) {
  if (!isWellFormedToken(token)) return undefined;

  const [record] = await db
    .select({
      id: passwordResetTokensTable.id,
      userId: passwordResetTokensTable.userId,
    })
    .from(passwordResetTokensTable)
    .where(
      and(
        eq(passwordResetTokensTable.tokenHash, hashResetToken(token)),
        isNull(passwordResetTokensTable.usedAt),
        gt(passwordResetTokensTable.expiresAt, new Date()),
      ),
    )
    .limit(1);

  return record;
}

async function issuePasswordReset(email: string): Promise<void> {
  const [user] = await db
    .select({ id: usersTable.id, email: usersTable.email })
    .from(usersTable)
    .where(eq(usersTable.email, email))
    .limit(1);

  if (!user) return;

  const rawToken = randomBytes(32).toString("base64url");
  const now = new Date();

  await db.transaction(async (tx) => {
    await tx
      .update(passwordResetTokensTable)
      .set({ usedAt: now })
      .where(
        and(
          eq(passwordResetTokensTable.userId, user.id),
          isNull(passwordResetTokensTable.usedAt),
        ),
      );

    await tx.insert(passwordResetTokensTable).values({
      userId: user.id,
      tokenHash: hashResetToken(rawToken),
      expiresAt: new Date(now.getTime() + RESET_EXPIRY_MS),
    });
  });

  await sendEmailWithRetry(
    () => sendPasswordResetEmail({ toEmail: user.email, token: rawToken }),
    { emailType: "password-reset", toEmail: user.email, userId: user.id },
  );
}

// POST /auth/password-reset/request
router.post("/auth/password-reset/request", async (req, res, next) => {
  try {
    const normalizedBody =
      typeof req.body?.email === "string"
        ? { ...req.body, email: req.body.email.trim() }
        : req.body;
    const parsed = RequestPasswordResetBody.safeParse(normalizedBody);
    if (!parsed.success) {
      res.status(422).json({ error: "Please enter a valid email address." });
      return;
    }

    const email = parsed.data.email.trim().toLowerCase();
    const ipKey = req.ip ?? "anonymous";
    const emailKey = hashResetToken(email);

    const ipLimit = await resetIpLimiter.check(ipKey);
    if (!ipLimit.ok) {
      sendRateLimited(res, "Too many requests. Please wait before trying again.", ipLimit.retryAfterSec);
      return;
    }

    const emailLimit = await resetEmailLimiter.check(emailKey);
    if (!emailLimit.ok) {
      sendRateLimited(res, "Too many requests. Please wait before trying again.", emailLimit.retryAfterSec);
      return;
    }

    // Begin account-specific work only after Express has finished the response.
    // This keeps the observable path identical for existing and unknown
    // addresses, including DB and mail timing.
    res.once("finish", () => {
      issuePasswordReset(email).catch(() => {
        // Never include the email, underlying error, or token here. Email
        // delivery failures already emit structured retry/alert records.
        console.error("[auth] Failed to prepare password reset");
      });
    });

    res.status(202).json(GENERIC_RESPONSE);
  } catch (error) {
    next(error);
  }
});

// GET /auth/reset-password — opened from the recovery email.
router.get("/auth/reset-password", async (req, res, next) => {
  try {
    const token = req.query.token;
    setResetPageHeaders(res);
    if (!isWellFormedToken(token) || !(await findActiveToken(token))) {
      res.status(400).send(
        resetResultPage(
          "Link expired or invalid",
          "This password reset link has expired, has already been used, or is invalid. Request a new link from the sign-in screen.",
          false,
        ),
      );
      return;
    }

    res.send(passwordResetForm(token));
  } catch (error) {
    next(error);
  }
});

// POST /auth/reset-password — browser form submission.
router.post("/auth/reset-password", async (req, res, next) => {
  try {
    const parsed = ResetPasswordBody.safeParse(req.body);
    const submittedToken = req.body?.token;

    setResetPageHeaders(res);

    if (!parsed.success) {
      if (isWellFormedToken(submittedToken) && (await findActiveToken(submittedToken))) {
        res.status(400).send(
          passwordResetForm(
            submittedToken,
            "Use at least 8 characters and enter the same password in both fields.",
          ),
        );
      } else {
        res.status(400).send(
          resetResultPage(
            "Link expired or invalid",
            "This password reset link has expired, has already been used, or is invalid. Request a new link from the sign-in screen.",
            false,
          ),
        );
      }
      return;
    }

    const { token, password, confirmPassword } = parsed.data;
    if (password !== confirmPassword) {
      if (await findActiveToken(token)) {
        res.status(400).send(passwordResetForm(token, "The passwords do not match."));
      } else {
        res.status(400).send(
          resetResultPage(
            "Link expired or invalid",
            "This password reset link has expired, has already been used, or is invalid. Request a new link from the sign-in screen.",
            false,
          ),
        );
      }
      return;
    }

    const candidate = await findActiveToken(token);
    if (!candidate) {
      res.status(400).send(
        resetResultPage(
          "Link expired or invalid",
          "This password reset link has expired, has already been used, or is invalid. Request a new link from the sign-in screen.",
          false,
        ),
      );
      return;
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const now = new Date();

    const resetSucceeded = await db.transaction(async (tx) => {
      // The conditional update is the one-time-use gate. Only one concurrent
      // submission can receive a returned row and continue.
      const [consumed] = await tx
        .update(passwordResetTokensTable)
        .set({ usedAt: now })
        .where(
          and(
            eq(passwordResetTokensTable.id, candidate.id),
            eq(passwordResetTokensTable.tokenHash, hashResetToken(token)),
            isNull(passwordResetTokensTable.usedAt),
            gt(passwordResetTokensTable.expiresAt, now),
          ),
        )
        .returning({ userId: passwordResetTokensTable.userId });

      if (!consumed) return false;

      const [updatedUser] = await tx
        .update(usersTable)
        .set({
          passwordHash,
          updatedAt: now,
          authVersion: sql`${usersTable.authVersion} + 1`,
        })
        .where(eq(usersTable.id, consumed.userId))
        .returning({ id: usersTable.id });

      if (!updatedUser) {
        throw new Error("Password reset account no longer exists");
      }

      // Revoke every other outstanding link for the account.
      await tx
        .update(passwordResetTokensTable)
        .set({ usedAt: now })
        .where(
          and(
            eq(passwordResetTokensTable.userId, consumed.userId),
            isNull(passwordResetTokensTable.usedAt),
          ),
        );

      return true;
    });

    if (!resetSucceeded) {
      res.status(400).send(
        resetResultPage(
          "Link already used",
          "This password reset link is no longer available. Request a new link from the sign-in screen.",
          false,
        ),
      );
      return;
    }

    res.send(
      resetResultPage(
        "Password updated",
        "Your password has been changed. Return to North + Neighbor and sign in with your new password.",
        true,
      ),
    );
  } catch (error) {
    next(error);
  }
});

function setResetPageHeaders(res: Response): void {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  );
}

function pageShell(title: string, content: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${title} — North + Neighbor</title>
</head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#1c1916;color:#f0eae0;">
  <main style="width:min(420px,calc(100% - 48px));padding:40px 28px;background:#252119;border:1px solid #3a332a;border-radius:16px;box-shadow:0 18px 60px rgba(0,0,0,.35);">
    ${content}
    <p style="color:#8a7b6e;font-size:12px;letter-spacing:.12em;text-transform:uppercase;margin:30px 0 0;">North + Neighbor</p>
  </main>
</body>
</html>`;
}

function passwordResetForm(token: string, error?: string): string {
  return pageShell(
    "Choose a new password",
    `<h1 style="font-size:26px;line-height:1.2;margin:0 0 10px;">Choose a new password</h1>
    <p style="color:#b9ad9f;line-height:1.6;margin:0 0 24px;">Use at least 8 characters. This secure link can only be used once.</p>
    ${error ? `<p role="alert" style="background:#3b1f1f;color:#fecaca;padding:12px 14px;border-radius:8px;margin:0 0 18px;">${error}</p>` : ""}
    <form method="post" action="/api/auth/reset-password">
      <input type="hidden" name="token" value="${token}">
      <label for="password" style="display:block;font-size:11px;font-weight:600;letter-spacing:.14em;margin:0 0 7px;color:#c4a46b;">NEW PASSWORD</label>
      <input id="password" name="password" type="password" minlength="8" maxlength="128" autocomplete="new-password" required autofocus
        style="box-sizing:border-box;width:100%;height:50px;padding:0 14px;border:1px solid #3a332a;border-radius:8px;background:#1c1916;color:#f0eae0;font-size:16px;margin:0 0 18px;">
      <label for="confirmPassword" style="display:block;font-size:11px;font-weight:600;letter-spacing:.14em;margin:0 0 7px;color:#c4a46b;">CONFIRM PASSWORD</label>
      <input id="confirmPassword" name="confirmPassword" type="password" minlength="8" maxlength="128" autocomplete="new-password" required
        style="box-sizing:border-box;width:100%;height:50px;padding:0 14px;border:1px solid #3a332a;border-radius:8px;background:#1c1916;color:#f0eae0;font-size:16px;margin:0 0 22px;">
      <button type="submit" style="width:100%;height:52px;border:0;border-radius:8px;background:#c4a46b;color:#1c1916;font-size:12px;font-weight:700;letter-spacing:.18em;cursor:pointer;">UPDATE PASSWORD</button>
    </form>`,
  );
}

function resetResultPage(title: string, body: string, success: boolean): string {
  return pageShell(
    title,
    `<div aria-hidden="true" style="width:42px;height:42px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:${success ? "#30412f" : "#3b1f1f"};color:${success ? "#bbf7d0" : "#fecaca"};font-size:22px;margin-bottom:18px;">${success ? "✓" : "×"}</div>
    <h1 style="font-size:26px;line-height:1.2;margin:0 0 10px;">${title}</h1>
    <p style="color:#b9ad9f;line-height:1.6;margin:0 0 24px;">${body}</p>
    ${
      success
        ? '<a href="north-neighbor://auth/login" style="display:flex;align-items:center;justify-content:center;height:52px;border-radius:8px;background:#c4a46b;color:#1c1916;text-decoration:none;font-size:12px;font-weight:700;letter-spacing:.16em;">RETURN TO SIGN IN</a>'
        : ""
    }`,
  );
}

export default router;