import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { getSessionUser } from './db.ts';
import type { UserProfile } from '../src/types/apotheca.ts';

declare global {
  namespace Express {
    interface Request {
      user?: UserProfile | null;
      sessionTokenHash?: string | null;
    }
  }
}

const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  return process.env.SESSION_SECRET || EPHEMERAL_FALLBACK_SECRET;
}

export function hashPassword(password: string): { hash: string; salt: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash: derived, salt };
}

export function verifyPassword(password: string, storedHash: string, storedSalt: string): boolean {
  try {
    const derived = crypto.scryptSync(password, storedSalt, 64);
    const expected = Buffer.from(storedHash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function generateSessionToken(): { rawToken: string; tokenHash: string; expiresAt: string } {
  const nonce = crypto.randomBytes(32).toString('hex');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(nonce).digest('hex');
  const rawToken = `${nonce}.${sig}`;
  const tokenHash = hashSessionToken(rawToken);
  const expires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  return { rawToken, tokenHash, expiresAt: expires };
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function extractBearerToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (!auth || typeof auth !== 'string') return null;
  const match = auth.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export function optionalAuthMiddleware(req: Request, _res: Response, next: NextFunction): void {
  const raw = extractBearerToken(req);
  if (!raw) {
    req.user = null;
    req.sessionTokenHash = null;
    next();
    return;
  }
  const tokenHash = hashSessionToken(raw);
  const user = getSessionUser(tokenHash);
  req.user = user;
  req.sessionTokenHash = user ? tokenHash : null;
  next();
}

export function requireAuthMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  next();
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 254;
}

export function isSafeHttpUrl(url: string): boolean {
  return /^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(url);
}

// Sliding window in-memory rate limiter
const rateBuckets = new Map<string, number[]>();

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
}) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${options.keyPrefix}:${req.user?.id ?? ip}`;
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const prev = rateBuckets.get(key) ?? [];
    const active = prev.filter((ts) => ts > cutoff);

    if (active.length >= options.maxRequests) {
      res.status(429).json({
        error: 'Too many requests in a short window. Please wait a few moments and retry.',
      });
      return;
    }

    active.push(now);
    rateBuckets.set(key, active);

    // Periodic bounded cleanup
    if (rateBuckets.size > 2000) {
      for (const [k, list] of rateBuckets.entries()) {
        if (list.every((ts) => ts <= cutoff)) {
          rateBuckets.delete(k);
        }
      }
    }
    next();
  };
}
