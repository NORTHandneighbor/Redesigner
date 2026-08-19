import jwt from "jsonwebtoken";

const SECRET = process.env.SESSION_SECRET;
if (!SECRET) {
  throw new Error("SESSION_SECRET must be set");
}

export interface JwtPayload {
  sub: string; // user id
  email: string;
  /** Missing only on legacy tokens issued before credential revocation existed. */
  authVersion?: number;
}

export function signToken(user: { id: string; email: string; authVersion: number }): string {
  const payload: JwtPayload = {
    sub: user.id,
    email: user.email,
    authVersion: user.authVersion,
  };
  return jwt.sign(payload, SECRET!, { expiresIn: "30d" });
}

export function verifyToken(token: string): JwtPayload {
  return jwt.verify(token, SECRET!) as JwtPayload;
}
