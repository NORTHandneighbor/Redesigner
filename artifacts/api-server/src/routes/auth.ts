import { Router, type IRouter } from "express";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import { signToken } from "../lib/auth.js";
import { requireAuth } from "../middlewares/requireAuth.js";
import {
  SignUpBody,
  LogInBody,
  UpdateMeBody,
} from "@workspace/api-zod";

const router: IRouter = Router();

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
      createdAt: usersTable.createdAt,
    });

  const token = signToken(user);
  res.status(201).json({ token, user });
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
  const token = signToken(user);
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
  const { displayName, email } = parsed.data;

  if (!displayName && !email) {
    res.status(400).json({ error: "Nothing to update" });
    return;
  }

  // Check email uniqueness if changing email
  if (email) {
    const normalised = email.toLowerCase();
    const existing = await db
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(eq(usersTable.email, normalised))
      .limit(1);
    if (existing.length > 0 && existing[0].id !== req.user!.sub) {
      res.status(409).json({ error: "An account with that email already exists" });
      return;
    }
  }

  const updateFields: Partial<{ displayName: string; email: string }> = {};
  if (displayName) updateFields.displayName = displayName;
  if (email) updateFields.email = email.toLowerCase();

  const [updated] = await db
    .update(usersTable)
    .set(updateFields)
    .where(eq(usersTable.id, req.user!.sub))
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
});

// GET /auth/me
router.get("/auth/me", requireAuth, async (req, res) => {
  const [row] = await db
    .select({
      id: usersTable.id,
      email: usersTable.email,
      displayName: usersTable.displayName,
      profilePhotoKey: usersTable.profilePhotoKey,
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

export default router;
