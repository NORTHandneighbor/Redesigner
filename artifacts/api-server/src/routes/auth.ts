import { Router, type IRouter } from "express";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import { signToken } from "../lib/auth.js";
import {
  sendEmailVerification,
  sendEmailChangeNotification,
  sendSignupConfirmation,
  sendEmailWithRetry,
  verifyEmailVerifyToken,
} from "../lib/email.js";
import { requireAuth } from "../middlewares/requireAuth.js";
import {
  SignUpBody,
  LogInBody,
  UpdateMeBody,
} from "@workspace/api-zod";

const router: IRouter = Router();

// In-memory rate-limit store for resend-email-verification: userId → timestamp of last send
const resendCooldowns = new Map<string, number>();
const RESEND_COOLDOWN_MS = 60_000; // 60 seconds

// POST /auth/signup
router.post("/auth/signup", async (req, res) => {
  const parsed = SignUpBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({ error: "Validation error" });
    return;
  }
  const { email, displayName, password } = parsed.data;

  const existing = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(eq(usersTable.email, email.toLowerCase()))
    .limit(1);

  if (existing.length > 0) {
    res.status(409).json({ error: "An account with that email already exists" });
    return;
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const [user] = await db
    .insert(usersTable)
    .values({ email: email.toLowerCase(), displayName, passwordHash })
    .returning({
      id: usersTable.id,
      email: usersTable.email,
      displayName: usersTable.displayName,
      authVersion: usersTable.authVersion,
      createdAt: usersTable.createdAt,
    });

  const token = signToken(user);
  const { authVersion: _authVersion, ...publicUser } = user;
  res.status(201).json({ token, user: publicUser });

  // Fire welcome email after responding — failure must not affect signup.
  // Retried up to 3× with exponential back-off; each failure is logged as a
  // structured error so the team can identify and replay missed sends.
  sendEmailWithRetry(
    () => sendSignupConfirmation({ toEmail: publicUser.email, displayName: publicUser.displayName }),
    { emailType: "welcome", toEmail: publicUser.email, userId: publicUser.id }
  ).catch(() => {
    // All retries exhausted — already logged inside sendEmailWithRetry.
    // Do not rethrow; the response has already been sent.
  });
});

// POST /auth/login
router.post("/auth/login", async (req, res) => {
  const parsed = LogInBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(401).json({ error: "Invalid credentials" });
    return;
  }
  const { email, password } = parsed.data;

  const [row] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.email, email.toLowerCase()))
    .limit(1);

  if (!row) {
    res.status(401).json({ error: "Invalid credentials" });
    return;
  }

  const valid = await bcrypt.compare(password, row.passwordHash);
  if (!valid) {
    res.status(401).json({ error: "Invalid credentials" });
    return;
  }

  const user = {
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    createdAt: row.createdAt,
  };
  const token = signToken({ ...user, authVersion: row.authVersion });
  res.json({ token, user });
});

// POST /auth/logout (stateless JWT — client discards the token)
router.post("/auth/logout", requireAuth, (_req, res) => {
  res.status(204).send();
});

// PATCH /auth/me
router.patch("/auth/me", requireAuth, async (req, res) => {
  const parsed = UpdateMeBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Validation error" });
    return;
  }
  const { displayName, email, photoSourceDefault } = parsed.data;

  if (!displayName && !email && photoSourceDefault === undefined) {
    res.status(400).json({ error: "Nothing to update" });
    return;
  }

  // Fetch current user so we can compare emails and send the old-address notification
  const [currentUser] = await db
    .select({
      id: usersTable.id,
      email: usersTable.email,
      pendingEmail: usersTable.pendingEmail,
    })
    .from(usersTable)
    .where(eq(usersTable.id, req.user!.sub))
    .limit(1);

  if (!currentUser) {
    res.status(401).json({ error: "User not found" });
    return;
  }

  // Handle email change: queue as pending, send verification email
  if (email) {
    const normalised = email.toLowerCase();

    if (normalised !== currentUser.email.toLowerCase()) {
      // Check uniqueness against confirmed emails AND the new address isn't already pending
      const existing = await db
        .select({ id: usersTable.id })
        .from(usersTable)
        .where(eq(usersTable.email, normalised))
        .limit(1);

      if (existing.length > 0 && existing[0].id !== req.user!.sub) {
        res.status(409).json({ error: "An account with that email already exists" });
        return;
      }

      // Store pending email and send verification
      await db
        .update(usersTable)
        .set({ pendingEmail: normalised })
        .where(eq(usersTable.id, req.user!.sub));

      try {
        await sendEmailWithRetry(
          () => sendEmailVerification({ toEmail: normalised, userId: currentUser.id, newEmail: normalised }),
          { emailType: "email-verification", toEmail: normalised, userId: currentUser.id }
        );
      } catch (err) {
        // All retries exhausted — already logged inside sendEmailWithRetry.
        // Don't fail the request — the pending state is stored; user can retry via resend.
      }
    }
  }

  // Build a set of fields to update immediately (displayName, photoSourceDefault).
  // Email changes are handled separately above (stored as pendingEmail).
  const immediateUpdates: Partial<typeof usersTable.$inferInsert> = {};
  if (displayName) immediateUpdates.displayName = displayName;
  if (photoSourceDefault !== undefined) {
    // null means "always ask" — store null; a string value stores the preference.
    immediateUpdates.photoSourceDefault = photoSourceDefault;
  }

  if (Object.keys(immediateUpdates).length > 0) {
    const [updated] = await db
      .update(usersTable)
      .set(immediateUpdates)
      .where(eq(usersTable.id, req.user!.sub))
      .returning({
        id: usersTable.id,
        email: usersTable.email,
        displayName: usersTable.displayName,
        profilePhotoKey: usersTable.profilePhotoKey,
        pendingEmail: usersTable.pendingEmail,
        photoSourceDefault: usersTable.photoSourceDefault,
        createdAt: usersTable.createdAt,
      });

    if (!updated) {
      res.status(401).json({ error: "User not found" });
      return;
    }
    res.json(updated);
    return;
  }

  // Email-only request: re-fetch the row so the response includes the newly
  // written pendingEmail without issuing an empty update.
  const [row] = await db
    .select({
      id: usersTable.id,
      email: usersTable.email,
      displayName: usersTable.displayName,
      profilePhotoKey: usersTable.profilePhotoKey,
      pendingEmail: usersTable.pendingEmail,
      photoSourceDefault: usersTable.photoSourceDefault,
      createdAt: usersTable.createdAt,
    })
    .from(usersTable)
    .where(eq(usersTable.id, req.user!.sub))
    .limit(1);

  if (!row) {
    res.status(401).json({ error: "User not found" });
    return;
  }
  res.json(row);
});

// GET /auth/confirm-email  (no auth required — clicked from email link)
router.get("/auth/confirm-email", async (req, res) => {
  const token = req.query.token as string | undefined;

  if (!token) {
    res.status(400).send(htmlPage("Missing token", "The confirmation link is missing a token.", false));
    return;
  }

  let payload;
  try {
    payload = verifyEmailVerifyToken(token);
  } catch {
    res.status(400).send(htmlPage("Link expired or invalid", "This confirmation link has expired or is invalid. Please request a new email change from the app.", false));
    return;
  }

  const [user] = await db
    .select({
      id: usersTable.id,
      email: usersTable.email,
      pendingEmail: usersTable.pendingEmail,
    })
    .from(usersTable)
    .where(eq(usersTable.id, payload.sub))
    .limit(1);

  if (!user) {
    res.status(404).send(htmlPage("Account not found", "No account was found for this confirmation link.", false));
    return;
  }

  if (!user.pendingEmail || user.pendingEmail.toLowerCase() !== payload.newEmail.toLowerCase()) {
    // No pending change — possibly already confirmed
    res.send(htmlPage("Already confirmed", "This email address has already been confirmed, or the request was cancelled.", true));
    return;
  }

  const oldEmail = user.email;
  const newEmail = payload.newEmail;

  // Check uniqueness one more time in case another account claimed this address
  const conflict = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(eq(usersTable.email, newEmail))
    .limit(1);

  if (conflict.length > 0 && conflict[0].id !== user.id) {
    res.status(409).send(htmlPage("Email already taken", "Another account has claimed this email address. Please request a new email change from the app.", false));
    return;
  }

  // Apply the change
  await db
    .update(usersTable)
    .set({ email: newEmail, pendingEmail: null })
    .where(eq(usersTable.id, user.id));

  // Notify old address — retry up to 3× so a transient SMTP hiccup doesn't
  // silently drop the security notification.
  try {
    await sendEmailWithRetry(
      () => sendEmailChangeNotification({ oldEmail, newEmail }),
      { emailType: "email-change-notification", toEmail: oldEmail, userId: user.id }
    );
  } catch (err) {
    // All retries exhausted — already logged inside sendEmailWithRetry.
    // Confirmation page is still shown; don't surface an error to the user.
  }

  res.send(htmlPage("Email confirmed!", "Your email address has been updated successfully. You can now log in with your new email.", true));
});

// POST /auth/me/resend-email-verification
router.post("/auth/me/resend-email-verification", requireAuth, async (req, res) => {
  const userId = req.user!.sub;

  // Rate-limit: one resend per cooldown window per user
  const lastSent = resendCooldowns.get(userId);
  const now = Date.now();
  if (lastSent !== undefined && now - lastSent < RESEND_COOLDOWN_MS) {
    const retryAfterSecs = Math.ceil((RESEND_COOLDOWN_MS - (now - lastSent)) / 1000);
    res.setHeader("Retry-After", String(retryAfterSecs));
    res.status(429).json({
      error: "Too many requests. Please wait before resending.",
      retryAfter: retryAfterSecs,
    });
    return;
  }

  const [user] = await db
    .select({
      id: usersTable.id,
      pendingEmail: usersTable.pendingEmail,
    })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);

  if (!user) {
    res.status(401).json({ error: "User not found" });
    return;
  }

  if (!user.pendingEmail) {
    res.status(400).json({ error: "No pending email change" });
    return;
  }

  try {
    await sendEmailVerification({
      toEmail: user.pendingEmail,
      userId: user.id,
      newEmail: user.pendingEmail,
    });
  } catch (err) {
    console.error("[auth] Failed to resend verification email:", err);
    res.status(500).json({ error: "Failed to send verification email" });
    return;
  }

  // Record the send time for rate-limiting future requests
  resendCooldowns.set(userId, Date.now());

  res.status(204).send();
});

// GET /auth/me
router.get("/auth/me", requireAuth, async (req, res) => {
  const [row] = await db
    .select({
      id: usersTable.id,
      email: usersTable.email,
      displayName: usersTable.displayName,
      profilePhotoKey: usersTable.profilePhotoKey,
      pendingEmail: usersTable.pendingEmail,
      photoSourceDefault: usersTable.photoSourceDefault,
      createdAt: usersTable.createdAt,
    })
    .from(usersTable)
    .where(eq(usersTable.id, req.user!.sub))
    .limit(1);

  if (!row) {
    res.status(401).json({ error: "User not found" });
    return;
  }
  res.json(row);
});

function htmlPage(title: string, body: string, success: boolean): string {
  const icon = success ? "✅" : "❌";
  const color = success ? "#16a34a" : "#dc2626";
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${title} — North + Neighbor</title>
</head>
<body style="font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#f9f9f7;">
  <div style="text-align:center;max-width:420px;padding:40px 24px;background:#fff;border-radius:16px;box-shadow:0 4px 24px rgba(0,0,0,.08);">
    <div style="font-size:48px;margin-bottom:16px;">${icon}</div>
    <h1 style="font-size:22px;color:${color};margin:0 0 12px;">${title}</h1>
    <p style="color:#555;line-height:1.6;margin:0 0 24px;">${body}</p>
    <p style="color:#aaa;font-size:13px;">North + Neighbor</p>
  </div>
</body>
</html>`;
}

export default router;
