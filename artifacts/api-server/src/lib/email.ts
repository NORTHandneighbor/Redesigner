import nodemailer from "nodemailer";
import jwt from "jsonwebtoken";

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
  return nodemailer.createTransport({
    jsonTransport: true,
  });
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

const FROM_ADDRESS = process.env.SMTP_FROM ?? "North + Neighbor <noreply@northneighbor.app>";

// ── Send functions ────────────────────────────────────────────────────────────

export async function sendEmailVerification(opts: {
  toEmail: string;
  userId: string;
  newEmail: string;
}): Promise<void> {
  const token = signEmailVerifyToken(opts.userId, opts.newEmail);
  const confirmUrl = `${getAppBaseUrl()}/api/auth/confirm-email?token=${encodeURIComponent(token)}`;

  const transporter = createTransporter();
  const info = await transporter.sendMail({
    from: FROM_ADDRESS,
    to: opts.newEmail,
    subject: "Confirm your new email address — North + Neighbor",
    text: [
      "Hi there,",
      "",
      "You requested to change your email address on North + Neighbor.",
      "",
      `Please confirm your new address by clicking the link below (valid for 24 hours):`,
      "",
      confirmUrl,
      "",
      "If you didn't request this change, you can safely ignore this email.",
      "",
      "— The North + Neighbor team",
    ].join("\n"),
    html: `
<!DOCTYPE html>
<html>
<body style="font-family: sans-serif; color: #1a1a1a; max-width: 520px; margin: 0 auto; padding: 32px 16px;">
  <h2 style="margin-bottom: 8px;">Confirm your new email</h2>
  <p style="color: #555;">You requested to change your email address on <strong>North + Neighbor</strong>.</p>
  <p style="margin: 24px 0;">
    <a href="${confirmUrl}"
       style="background:#1a1a1a;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:600;display:inline-block;">
      Confirm new email
    </a>
  </p>
  <p style="color:#888;font-size:13px;">This link expires in 24 hours. If you didn't request this change, you can safely ignore this email.</p>
</body>
</html>`,
  });

  // In dev (jsonTransport), log the confirmation URL so developers can test
  if ((transporter as any).transporter?.name === "JSONTransport") {
    console.log("[email] Email verification link (dev):", confirmUrl);
    console.log("[email] Mail JSON:", (info as any).message);
  }
}

export async function sendEmailChangeNotification(opts: {
  oldEmail: string;
  newEmail: string;
}): Promise<void> {
  const transporter = createTransporter();
  const info = await transporter.sendMail({
    from: FROM_ADDRESS,
    to: opts.oldEmail,
    subject: "Your email address was changed — North + Neighbor",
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
    html: `
<!DOCTYPE html>
<html>
<body style="font-family: sans-serif; color: #1a1a1a; max-width: 520px; margin: 0 auto; padding: 32px 16px;">
  <h2 style="margin-bottom: 8px;">Your email address was changed</h2>
  <p style="color: #555;">The email address on your <strong>North + Neighbor</strong> account was updated to:</p>
  <p style="font-weight:600;">${opts.newEmail}</p>
  <p style="color:#555;">If you made this change, no action is needed.</p>
  <p style="color:#888;font-size:13px;">If you didn't request this change, please contact support immediately.</p>
</body>
</html>`,
  });

  if ((transporter as any).transporter?.name === "JSONTransport") {
    console.log("[email] Change notification (dev):", JSON.stringify({ to: opts.oldEmail, newEmail: opts.newEmail }));
  }
}

export async function sendSignupConfirmation(opts: {
  toEmail: string;
  displayName: string;
}): Promise<void> {
  const transporter = createTransporter();
  const info = await transporter.sendMail({
    from: FROM_ADDRESS,
    to: opts.toEmail,
    subject: "Welcome to North + Neighbor!",
    text: [
      `Hi ${opts.displayName},`,
      "",
      "Welcome to North + Neighbor! Your account has been created and you're all set.",
      "",
      "Open the app to start exploring design ideas for your home.",
      "",
      "We're excited to have you.",
      "",
      "— The North + Neighbor team",
    ].join("\n"),
    html: `
<!DOCTYPE html>
<html>
<body style="font-family: sans-serif; color: #1a1a1a; max-width: 520px; margin: 0 auto; padding: 32px 16px;">
  <h2 style="margin-bottom: 8px;">Welcome to North + Neighbor</h2>
  <p style="color: #555;">Hi <strong>${opts.displayName}</strong>, your account has been created and you're all set.</p>
  <p style="color: #555;">Open the app to start exploring design ideas for your home — we're excited to have you.</p>
  <p style="color:#888;font-size:13px;margin-top:32px;">— The North + Neighbor team</p>
</body>
</html>`,
  });

  if ((transporter as any).transporter?.name === "JSONTransport") {
    console.log("[email] Welcome email (dev):", JSON.stringify({ to: opts.toEmail, displayName: opts.displayName }));
    console.log("[email] Mail JSON:", (info as any).message);
  }
}
