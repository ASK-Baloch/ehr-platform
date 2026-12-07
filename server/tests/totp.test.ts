import { base32Decode, base32Encode, totp, verifyTotp } from '../src/utils/totp';

it('matches the RFC 6238 SHA-1 test vectors', () => {
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  expect(totp(secret, 59_000)).toBe('287082');
  expect(totp(secret, 1111111109_000)).toBe('081804');
  expect(totp(secret, 2000000000_000)).toBe('279037');
  expect(base32Decode(secret).toString()).toBe('12345678901234567890');
  expect(verifyTotp(secret, '287082', 59_000)).toBe(true);
  expect(verifyTotp(secret, '287083', 59_000)).toBe(false);
});
