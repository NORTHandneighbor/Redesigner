import type { Request, Response, NextFunction } from "express";
import { db, usersTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { requireAuth } from "../middlewares/requireAuth.js";

/**
 * Only these accounts may manage the catalog or review (approve/reject)
 * generated renders. Compared against the user's CURRENT email from the
 * database (not the JWT claim, which can go stale after an email change).
 */
export const ADMIN_EMAILS = new Set([
  "jaioee11@gmail.com",
  "snludwig@gmail.com",
  "northandneighbor@gmail.com",
]);

/** Express middleware: authenticated AND on the admin allowlist. */
export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  requireAuth(req, res, async () => {
    try {
      const [row] = await db
        .select({ email: usersTable.email })
        .from(usersTable)
        .where(eq(usersTable.id, req.user!.sub))
        .limit(1);
      if (!row || !ADMIN_EMAILS.has(row.email.toLowerCase())) {
        res.status(403).json({ error: "You don't have permission to perform this action" });
        return;
      }
      next();
    } catch (err) {
      next(err);
    }
  });
}
