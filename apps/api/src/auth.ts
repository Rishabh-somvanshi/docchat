import { Router, type Request, type Response, type NextFunction } from "express";
import bcrypt from "bcryptjs";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { pool } from "./db.js";
import { config } from "./config.js";
import { HttpError } from "./errors.js";

export const SESSION_COOKIE = "docchat_session";

declare module "express-serve-static-core" {
  interface Request {
    userId?: string;
  }
}

const credentials = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(8, "Password must be at least 8 characters").max(200),
});

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

async function startSession(res: Response, userId: string): Promise<void> {
  // The cookie holds a random token; the database stores only its hash.
  const token = randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + config.sessionDays * 24 * 60 * 60 * 1000);
  await pool.query("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)", [
    hashToken(token),
    userId,
    expires,
  ]);
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: config.secureCookies,
    expires,
    path: "/",
  });
}

export async function requireUser(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const token = req.cookies?.[SESSION_COOKIE];
  if (typeof token !== "string" || token.length === 0) return next(new HttpError(401, "Please sign in"));
  const { rows } = await pool.query<{ user_id: string }>(
    "SELECT user_id FROM sessions WHERE token_hash = $1 AND expires_at > now()",
    [hashToken(token)],
  );
  if (rows.length === 0) return next(new HttpError(401, "Please sign in"));
  req.userId = rows[0].user_id;
  next();
}

export const authRouter = Router();

authRouter.post("/signup", async (req, res) => {
  const { email, password } = credentials.parse(req.body);
  const hash = await bcrypt.hash(password, 12);
  const { rows } = await pool.query<{ id: string }>(
    "INSERT INTO users (email, password_hash) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id",
    [email, hash],
  );
  if (rows.length === 0) throw new HttpError(409, "An account with this email already exists");
  await startSession(res, rows[0].id);
  res.status(201).json({ user: { id: rows[0].id, email } });
});

authRouter.post("/login", async (req, res) => {
  const { email, password } = credentials.parse(req.body);
  const { rows } = await pool.query<{ id: string; password_hash: string }>(
    "SELECT id, password_hash FROM users WHERE lower(email) = $1",
    [email],
  );
  // Same message for unknown email and wrong password, so accounts can't be probed.
  const ok = rows.length > 0 && (await bcrypt.compare(password, rows[0].password_hash));
  if (!ok) throw new HttpError(401, "Email or password is incorrect");
  await startSession(res, rows[0].id);
  res.json({ user: { id: rows[0].id, email } });
});

authRouter.post("/logout", async (req, res) => {
  const token = req.cookies?.[SESSION_COOKIE];
  if (typeof token === "string") await pool.query("DELETE FROM sessions WHERE token_hash = $1", [hashToken(token)]);
  res.clearCookie(SESSION_COOKIE, { path: "/" });
  res.status(204).end();
});

authRouter.get("/me", requireUser, async (req, res) => {
  const { rows } = await pool.query<{ email: string }>("SELECT email FROM users WHERE id = $1", [req.userId]);
  res.json({ user: { id: req.userId, email: rows[0]?.email } });
});

// Deleting the account removes every document, chunk, chat and session (ON DELETE CASCADE).
authRouter.delete("/account", requireUser, async (req, res) => {
  await pool.query("DELETE FROM users WHERE id = $1", [req.userId]);
  res.clearCookie(SESSION_COOKIE, { path: "/" });
  res.status(204).end();
});
