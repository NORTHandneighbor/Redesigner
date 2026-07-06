import { Router, type IRouter, type Request, type Response } from "express";
import { eq } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import { requireAuth } from "../middlewares/requireAuth.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { SetProfilePhotoBody } from "@workspace/api-zod";

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();

/**
 * PUT /auth/me/profile-photo
 * Set or replace the current user's profile photo.
 * The client uploads via presigned URL first, then calls this endpoint with the resulting objectPath.
 */
router.put("/auth/me/profile-photo", requireAuth, async (req: Request, res: Response) => {
  const parsed = SetProfilePhotoBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Missing or invalid storageKey" });
    return;
  }

  const { storageKey } = parsed.data;
  const userId = req.user!.sub;

  // Set ACL so only this user can access it
  let normalizedKey = storageKey;
  try {
    normalizedKey = await objectStorageService.trySetObjectEntityAclPolicy(storageKey, {
      owner: userId,
      visibility: "private",
    });
  } catch (err) {
    req.log.warn({ err }, "Could not set ACL on profile photo object");
    // Non-fatal — still update the record
  }

  try {
    const [updated] = await db
      .update(usersTable)
      .set({ profilePhotoKey: normalizedKey, updatedAt: new Date() })
      .where(eq(usersTable.id, userId))
      .returning({
        id: usersTable.id,
        email: usersTable.email,
        displayName: usersTable.displayName,
        profilePhotoKey: usersTable.profilePhotoKey,
        createdAt: usersTable.createdAt,
      });

    if (!updated) {
      res.status(401).json({ error: "User not found" });
      return;
    }

    res.json(updated);
  } catch (error) {
    req.log.error({ err: error }, "Error updating profile photo");
    res.status(500).json({ error: "Failed to update profile photo" });
  }
});

export default router;
