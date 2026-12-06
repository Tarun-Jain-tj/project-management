import { describe, expect, it } from 'vitest';
import { hashPassword, issueToken, verifyPassword, verifyToken } from '../src/auth.js';

describe('authentication helpers', () => {
  it('hashes passwords and rejects mismatches', async () => {
    const stored = await hashPassword('a-long-test-password');
    expect(stored).not.toContain('a-long-test-password');
    await expect(verifyPassword('a-long-test-password', stored)).resolves.toBe(true);
    await expect(verifyPassword('wrong-password', stored)).resolves.toBe(false);
  });

  it('issues signed tokens and rejects tampering', () => {
    const token = issueToken('user-123');
    expect(verifyToken(token)).toBe('user-123');
    expect(verifyToken(`${token.slice(0, -1)}x`)).toBeNull();
    expect(verifyToken('not-a-token')).toBeNull();
  });
});