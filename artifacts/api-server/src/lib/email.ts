import nodemailer from "nodemailer";
import jwt from "jsonwebtoken";
import { createHash } from "crypto";

const SECRET = process.env.SESSION_SECRET!;
const EMAIL_VERIFY_EXPIRY = "24h";

// ── Token helpers ──────────────────────────────────────────────────────────────

export interface EmailVerifyPayload {
  sub: string;   // userId
  newEmail: string;
  type: "email-verify";
}

export function signEmailVerifyToken(userId: string, newEmail: string): string {
  const payload: EmailVerifyPayload = { sub: userId, newEmail, type: "email-verify" };
  return jwt.sign(payload, SECRET, { expiresIn: EMAIL_VERIFY_EXPIRY });
}

export function verifyEmailVerifyToken(token: string): EmailVerifyPayload {
  const decoded = jwt.verify(token, SECRET) as EmailVerifyPayload;
  if (decoded.type !== "email-verify") {
    throw new Error("Invalid token type");
  }
  return decoded;
}

// ── Email alert / retry helpers ───────────────────────────────────────────────

/**
 * Context attached to every email-failure log so ops can identify and replay
 * a failed send without digging through request traces.
 */
export interface EmailFailureContext {
  emailType: "welcome" | "email-verification" | "email-change-notification" | "password-reset";
  toEmail: string;
  /** The authenticated user id, when available */
  userId?: string;
  attempt: number;
  error: unknown;
}

function logEmailFailure(ctx: EmailFailureContext): void {
  console.error(
    JSON.stringify({
      level: "error",
      source: "email",
      emailType: ctx.emailType,
      toEmail: ctx.toEmail,
      ...(ctx.userId ? { userId: ctx.userId } : {}),
      attempt: ctx.attempt,
      message: `[email] ALERT: failed to send ${ctx.emailType} to ${ctx.toEmail} (attempt ${ctx.attempt})`,
      error: ctx.error instanceof Error
        ? { name: ctx.error.name, message: ctx.error.message }
        : String(ctx.error),
    })
  );
}

/**
 * POST a notification to OPS_ALERT_WEBHOOK_URL (e.g. a Slack incoming webhook)
 * when all email send attempts are exhausted.  The webhook URL is read at
 * call-time so it can be rotated without a restart.  Failures are swallowed
 * so a bad webhook never masks the original error.
 */
async function sendOpsAlert(
  ctx: Omit<EmailFailureContext, "attempt">,
  maxAttempts: number
): Promise<void> {
  const webhookUrl = process.env.OPS_ALERT_WEBHOOK_URL;
  if (!webhookUrl) return;

  const errorText =
    ctx.error instanceof Error
      ? `${ctx.error.name}: ${ctx.error.message}`
      : String(ctx.error);

  const payload = {
    text: [
      `🚨 *Email send failed after ${maxAttempts} attempts*`,
      `• *Type:* ${ctx.emailType}`,
      `• *To:* ${ctx.toEmail}`,
      ...(ctx.userId ? [`• *User ID:* ${ctx.userId}`] : []),
      `• *Error:* ${errorText}`,
    ].join("\n"),
  };

  try {
    await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch (alertErr) {
    // Never let a webhook failure propagate — the original error is what matters.
    console.error("[email] Failed to send ops alert:", alertErr);
  }
}

/**
 * Retry `fn` up to `maxAttempts` times using exponential back-off.
 * Logs a structured error on every failure and re-throws after exhausting
 * attempts so callers can decide whether to surface an error response.
 * When all attempts are exhausted a notification is sent to OPS_ALERT_WEBHOOK_URL
 * (if configured) so the team can manually replay the send.
 */
export async function sendEmailWithRetry(
  fn: () => Promise<void>,
  ctx: Omit<EmailFailureContext, "attempt" | "error">,
  { maxAttempts = 3, baseDelayMs = 500 }: { maxAttempts?: number; baseDelayMs?: number } = {}
): Promise<void> {
  let lastErr: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await fn();
      return; // success — nothing more to do
    } catch (err) {
      lastErr = err;
      logEmailFailure({ ...ctx, attempt, error: err });

      if (attempt < maxAttempts) {
        // Exponential back-off: 500 ms, 1 000 ms, 2 000 ms …
        const delay = baseDelayMs * Math.pow(2, attempt - 1);
        await new Promise<void>((resolve) => setTimeout(resolve, delay));
      }
    }
  }

  // All attempts exhausted — fire an ops alert so the team is notified
  // immediately without needing to poll logs.
  await sendOpsAlert({ ...ctx, error: lastErr }, maxAttempts);

  // Re-throw so the caller can decide whether to surface a 500 or silently
  // continue (fire-and-forget).
  throw new Error(
    `[email] All ${maxAttempts} attempts to send ${ctx.emailType} to ${ctx.toEmail} failed.`
  );
}

// ── Transporter ───────────────────────────────────────────────────────────────

function createTransporter() {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT ?? 587);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  if (host && user && pass) {
    return nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: { user, pass },
    });
  }

  // Development fallback: log to console
  return nodemailer.createTransport({ jsonTransport: true });
}

function isDevTransport(transporter: ReturnType<typeof createTransporter>): boolean {
  // nodemailer wraps jsonTransport inside a base transport layer
  const t = transporter as any;
  return (
    t.transporter?.name === "JSONTransport" ||
    t.options?.jsonTransport === true
  );
}

function getAppBaseUrl(): string {
  if (process.env.REPLIT_DEV_DOMAIN) {
    return `https://${process.env.REPLIT_DEV_DOMAIN}`;
  }
  if (process.env.APP_BASE_URL) {
    return process.env.APP_BASE_URL;
  }
  return "http://localhost:3000";
}

function getPasswordResetBaseUrl(): string {
  const rawBaseUrl =
    process.env.APP_BASE_URL ??
    (process.env.REPLIT_DEV_DOMAIN
      ? `https://${process.env.REPLIT_DEV_DOMAIN}`
      : "http://localhost:3000");
  const parsed = new URL(rawBaseUrl);
  const isLocalDevelopment =
    parsed.hostname === "localhost" ||
    parsed.hostname === "127.0.0.1" ||
    parsed.hostname === "::1";

  if (parsed.protocol !== "https:" && !isLocalDevelopment) {
    throw new Error("Password reset links require an HTTPS APP_BASE_URL");
  }
  if (process.env.NODE_ENV === "production" && parsed.protocol !== "https:") {
    throw new Error("Password reset links require HTTPS in production");
  }

  return parsed.origin;
}

const FROM_ADDRESS = process.env.SMTP_FROM ?? "North + Neighbor <noreply@northneighbor.app>";

// Optional reply-to address (e.g. support@northneighbor.app).
// When set, replies from users land somewhere monitored rather than a no-reply box.
const REPLY_TO = process.env.SMTP_REPLY_TO ?? undefined;

// ── Deliverability headers ────────────────────────────────────────────────────
// These are attached to every outgoing message to reduce spam-scoring and
// improve how receiving servers classify the mail.
//
//  Precedence: transactional — explicitly labels the mail as triggered by a
//    user action, not bulk/marketing. Gmail and Outlook use this to decide
//    which tab to file the message in.
//
//  X-Entity-Ref-ID — a per-message content hash used by some providers (e.g.
//    SendGrid) to deduplicate identical sends within a short window. We derive
//    it from the recipient + subject so repeated retries don't produce duplicate
//    inbox entries.
//
//  Auto-Submitted: auto-generated — required by RFC 3834 for server-originated
//    messages; tells vacation-responder and out-of-office systems not to reply.

function makeDeliverabilityHeaders(to: string, subject: string): Record<string, string> {
  const refId = createHash("sha256")
    .update(`${to}|${subject}|${Date.now().toString().slice(0, -3)}`) // 1-second granularity
    .digest("hex")
    .slice(0, 32);

  return {
    Precedence: "transactional",
    "X-Entity-Ref-ID": refId,
    "Auto-Submitted": "auto-generated",
    ...(REPLY_TO ? { "Reply-To": REPLY_TO } : {}),
  };
}

// ── Shared HTML wrapper ───────────────────────────────────────────────────────
// Uses a centered table so body styles aren't stripped by Gmail / Outlook.

function emailHtml(title: string, bodyContent: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Type" content="text/html; charset=utf-8">
  <title>${title}</title>
</head>
<body style="margin:0;padding:0;background:#f5f5f2;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f5f2;padding:32px 0;">
    <tr>
      <td align="center">
        <table role="presentation" width="520" cellpadding="0" cellspacing="0"
               style="max-width:520px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 2px 12px rgba(0,0,0,.06);">
          <!-- Header bar -->
          <tr>
            <td style="background:#1a1a1a;padding:20px 32px;">
              <span style="color:#ffffff;font-size:16px;font-weight:600;letter-spacing:.02em;">North + Neighbor</span>
            </td>
          </tr>
          <!-- Body -->
          <tr>
            <td style="padding:32px;">
              ${bodyContent}
            </td>
          </tr>
          <!-- Footer -->
          <tr>
            <td style="padding:20px 32px;background:#f9f9f7;border-top:1px solid #ebebeb;">
              <p style="margin:0;color:#aaa;font-size:12px;line-height:1.5;">
                You received this email because you have an account with North + Neighbor.<br>
                If you have questions, reply to this email and we'll be happy to help.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

// ── Send functions ────────────────────────────────────────────────────────────

export async function sendEmailVerification(opts: {
  toEmail: string;
  userId: string;
  newEmail: string;
}): Promise<void> {
  const token = signEmailVerifyToken(opts.userId, opts.newEmail);
  const confirmUrl = `${getAppBaseUrl()}/api/auth/confirm-email?token=${encodeURIComponent(token)}`;

  const transporter = createTransporter();
  const subject = "Confirm your new email address — North + Neighbor";
  const info = await transporter.sendMail({
    from: FROM_ADDRESS,
    to: opts.newEmail,
    subject,
    headers: makeDeliverabilityHeaders(opts.newEmail, subject),
    text: [
      "Hi there,",
      "",
      "You requested to change your email address on North + Neighbor.",
      "",
      "Please confirm your new address by clicking the link below (valid for 24 hours):",
      "",
      confirmUrl,
      "",
      "If you didn't request this change, you can safely ignore this email.",
      "",
      "— The North + Neighbor team",
    ].join("\n"),
    html: emailHtml("Confirm your new email — North + Neighbor", `
      <h2 style="margin:0 0 12px;font-size:20px;font-weight:600;color:#1a1a1a;">Confirm your new email</h2>
      <p style="margin:0 0 16px;color:#555;line-height:1.6;">
        You requested to change your email address on <strong>North + Neighbor</strong>.
        Click the button below to confirm your new address.
      </p>
      <table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0;">
        <tr>
          <td style="border-radius:8px;background:#1a1a1a;">
            <a href="${confirmUrl}"
               style="display:inline-block;padding:12px 24px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;border-radius:8px;">
              Confirm new email
            </a>
          </td>
        </tr>
      </table>
      <p style="margin:0;color:#888;font-size:13px;line-height:1.5;">
        This link expires in 24 hours. If you didn't request this change, you can safely ignore this email —
        your current address will remain active.
      </p>
    `),
  });

  if (isDevTransport(transporter)) {
    console.log("[email] Email verification link (dev):", confirmUrl);
    console.log("[email] Mail JSON:", (info as any).message);
  }
}

export async function sendEmailChangeNotification(opts: {
  oldEmail: string;
  newEmail: string;
}): Promise<void> {
  const transporter = createTransporter();
  const subject = "Your email address was changed — North + Neighbor";
  const info = await transporter.sendMail({
    from: FROM_ADDRESS,
    to: opts.oldEmail,
    subject,
    headers: makeDeliverabilityHeaders(opts.oldEmail, subject),
    text: [
      "Hi,",
      "",
      "We're letting you know that the email address on your North + Neighbor account",
      `was changed to: ${opts.newEmail}`,
      "",
      "If you made this change, no action is needed.",
      "",
      "If you didn't make this change, please contact our support team immediately.",
      "",
      "— The North + Neighbor team",
    ].join("\n"),
    html: emailHtml("Your email address was changed — North + Neighbor", `
      <h2 style="margin:0 0 12px;font-size:20px;font-weight:600;color:#1a1a1a;">Your email address was changed</h2>
      <p style="margin:0 0 16px;color:#555;line-height:1.6;">
        The email address on your <strong>North + Neighbor</strong> account was updated to:
      </p>
      <p style="margin:0 0 16px;font-weight:600;font-size:16px;color:#1a1a1a;">${opts.newEmail}</p>
      <p style="margin:0 0 12px;color:#555;line-height:1.6;">If you made this change, no action is needed.</p>
      <p style="margin:0;color:#888;font-size:13px;line-height:1.5;">
        If you didn't request this change, please contact support immediately by replying to this email.
      </p>
    `),
  });

  if (isDevTransport(transporter)) {
    console.log("[email] Change notification (dev):", JSON.stringify({ to: opts.oldEmail, newEmail: opts.newEmail }));
    console.log("[email] Mail JSON:", (info as any).message);
  }
}

export async function sendPasswordResetEmail(opts: {
  toEmail: string;
  token: string;
}): Promise<void> {
  const resetUrl = `${getPasswordResetBaseUrl()}/api/auth/reset-password?token=${encodeURIComponent(opts.token)}`;
  const transporter = createTransporter();
  const subject = "Reset your password — North + Neighbor";
  const info = await transporter.sendMail({
    from: FROM_ADDRESS,
    to: opts.toEmail,
    subject,
    headers: makeDeliverabilityHeaders(opts.toEmail, subject),
    text: [
      "Hi there,",
      "",
      "We received a request to reset your North + Neighbor password.",
      "",
      "Use the secure link below within 60 minutes to choose a new password:",
      "",
      resetUrl,
      "",
      "This link can only be used once. If you didn't request a password reset, you can safely ignore this email.",
      "",
      "— The North + Neighbor team",
    ].join("\n"),
    html: emailHtml("Reset your password — North + Neighbor", `
      <h2 style="margin:0 0 12px;font-size:20px;font-weight:600;color:#1a1a1a;">Reset your password</h2>
      <p style="margin:0 0 16px;color:#555;line-height:1.6;">
        We received a request to reset your <strong>North + Neighbor</strong> password.
        Use the button below to choose a new one.
      </p>
      <table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0;">
        <tr>
          <td style="border-radius:8px;background:#1a1a1a;">
            <a href="${resetUrl}"
               style="display:inline-block;padding:12px 24px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;border-radius:8px;">
              Choose a new password
            </a>
          </td>
        </tr>
      </table>
      <p style="margin:0;color:#888;font-size:13px;line-height:1.5;">
        This one-time link expires in 60 minutes. If you didn't request a password reset,
        you can safely ignore this email and your password will stay the same.
      </p>
    `),
  });

  if (isDevTransport(transporter)) {
    // Do not print the mail body or reset URL: both contain the raw credential.
    console.log("[email] Password reset email generated (dev):", JSON.stringify({ to: opts.toEmail }));
    void info;
  }
}

export async function sendSignupConfirmation(opts: {
  toEmail: string;
  displayName: string;
}): Promise<void> {
  const transporter = createTransporter();

  // Escape display name to prevent HTML injection in the email body
  const safeName = opts.displayName
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

  const subject = "Welcome to North + Neighbor!";
  const info = await transporter.sendMail({
    from: FROM_ADDRESS,
    to: opts.toEmail,
    subject,
    headers: makeDeliverabilityHeaders(opts.toEmail, subject),
    // Plain-text version (always include for spam filter compliance)
    text: [
      `Hi ${opts.displayName},`,
      "",
      "Welcome to North + Neighbor!",
      "",
      "Your account is ready. Open the app to start exploring design ideas for your home.",
      "",
      "We're excited to have you.",
      "",
      "— The North + Neighbor team",
    ].join("\n"),
    html: emailHtml("Welcome to North + Neighbor!", `
      <h2 style="margin:0 0 12px;font-size:20px;font-weight:600;color:#1a1a1a;">Welcome to North + Neighbor 👋</h2>
      <p style="margin:0 0 16px;color:#555;line-height:1.6;">
        Hi <strong>${safeName}</strong>,<br>
        your account is ready and you're all set.
      </p>
      <p style="margin:0 0 24px;color:#555;line-height:1.6;">
        Open the app to start exploring design ideas for your home. We can't wait to see what you create.
      </p>
      <p style="margin:0;color:#888;font-size:13px;line-height:1.5;">
        We're excited to have you on board.
      </p>
    `),
  });

  if (isDevTransport(transporter)) {
    console.log("[email] Welcome email (dev):", JSON.stringify({ to: opts.toEmail, displayName: opts.displayName }));
    console.log("[email] Mail JSON:", (info as any).message);
  }
}
