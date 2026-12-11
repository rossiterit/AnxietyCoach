import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashSecret, verifySecret, base32Decode, totpCode, verifyTotp } from '../server/security.js';

test('passwords hash and verify', () => {
  const h = hashSecret('a long passphrase');
  assert.ok(verifySecret('a long passphrase', h));
  assert.ok(!verifySecret('wrong', h));
  assert.notEqual(h, hashSecret('a long passphrase'), 'salted');
});

test('TOTP matches the RFC 6238 test vector', () => {
  // RFC 6238 SHA-1 secret "12345678901234567890", T = 59s -> 94287082 (last 6 digits 287082)
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  assert.equal(base32Decode(secret).toString(), '12345678901234567890');
  assert.equal(totpCode(secret, 59_000), '287082');
  assert.equal(totpCode(secret, 1111111109_000), '081804');
  assert.ok(verifyTotp(secret, '287082', 59_000));
  assert.ok(!verifyTotp(secret, '287083', 59_000));
  assert.ok(!verifyTotp(secret, 'abc', 59_000));
});
