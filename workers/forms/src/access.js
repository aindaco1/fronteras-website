import { sessions } from './auth.js';
import { readBoundedJson } from '@dustwave/worker-core/response-body';
import { sha256Hex } from '@dustwave/worker-core/crypto';

export class FormError extends Error {}
export function requireCondition(condition, code, status = 400) {
  if (!condition) throw Object.assign(new FormError(code), { status });
}

export function local(env) {
  return env.MODE === 'local' && /^http:\/\/127\.0\.0\.1:\d+$/.test(env.SITE_BASE);
}

export function admins(env) {
  return (env.ADMIN_EMAILS || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
}

export async function authorize(request, env) {
  if (local(env)) {
    requireCondition(env.REVIEW_SESSION && request.headers.get('Cookie')?.split(/;\s*/).includes(
      'fronteras_review=' + env.REVIEW_SESSION), 'unauthorized', 401);
    return admins(env)[0];
  }
  const session=await sessions(env).authorize(request);
  requireCondition(session,'unauthorized',401);
  return session.email;
}

export async function body(request, size) {
  requireCondition(/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type') || ''), 'invalid_type', 415);
  const data = await readBoundedJson(request, size).catch(() => null);
  requireCondition(data && typeof data === 'object' && !Array.isArray(data), 'invalid_body');
  return data;
}

export async function limit(request, db) {
  const now = Date.now(), minute = Math.floor(now / 60000);
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  for (const [key, max] of [[await sha256Hex(ip + ':' + minute), 15], ['site:' + minute, 60]]) {
    const count = await db.prepare(`INSERT INTO sponsor_limits(key,count,expires) VALUES(?,1,?)
      ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count`).bind(key, now + 120000).first('count');
    requireCondition(count <= max, 'rate_limited', 429);
  }
}
