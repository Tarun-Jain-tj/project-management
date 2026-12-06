import { createHmac, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';

const scrypt = (password: string, salt: Buffer) => new Promise<Buffer>((resolve, reject) => {
  scryptCallback(password, salt, 64, (error, key) => error ? reject(error) : resolve(key as Buffer));
});

if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET must be set in production.');
}

const jwtSecret = process.env.JWT_SECRET ?? 'local-development-secret-change-before-deploy-32';
const jwtIssuer = 'project-management-platform';

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt);
  return `scrypt$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algorithm, saltText, keyText] = stored.split('$');
  if (algorithm !== 'scrypt' || !saltText || !keyText) return false;
  const expected = Buffer.from(keyText, 'base64url');
  const actual = await scrypt(password, Buffer.from(saltText, 'base64url'));
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function signature(input: string): string {
  return createHmac('sha256', jwtSecret).update(input).digest('base64url');
}

export function issueToken(userId: string): string {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ sub: userId, iss: jwtIssuer, iat: now, exp: now + 3600 })).toString('base64url');
  const signingInput = `${header}.${payload}`;
  return `${signingInput}.${signature(signingInput)}`;
}

export function verifyToken(token: string): string | null {
  const [headerPart, payloadPart, suppliedSignature, extra] = token.split('.');
  if (!headerPart || !payloadPart || !suppliedSignature || extra) return null;
  const signingInput = `${headerPart}.${payloadPart}`;
  const expectedSignature = Buffer.from(signature(signingInput));
  const actualSignature = Buffer.from(suppliedSignature);
  if (actualSignature.length !== expectedSignature.length || !timingSafeEqual(actualSignature, expectedSignature)) return null;

  try {
    const header = JSON.parse(Buffer.from(headerPart, 'base64url').toString('utf8')) as { alg?: string };
    const claims = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8')) as { sub?: string; iss?: string; exp?: number };
    if (header.alg !== 'HS256' || claims.iss !== jwtIssuer || typeof claims.sub !== 'string' || typeof claims.exp !== 'number' || claims.exp <= Date.now() / 1000) return null;
    return claims.sub;
  } catch {
    return null;
  }
}