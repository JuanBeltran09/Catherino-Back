import { ConfigService } from '@nestjs/config';
import { createHmac, randomBytes } from 'node:crypto';
import { AdminMfaService } from './admin-mfa.service';

describe('AdminMfaService', () => {
  const encryptionKey = randomBytes(32).toString('base64');
  const mockConfig = {
    get: jest.fn((key: string) =>
      key === 'ADMIN_MFA_ENCRYPTION_KEY' ? encryptionKey : undefined,
    ),
  } as unknown as ConfigService;

  const service = new AdminMfaService(mockConfig);

  const computeTotp = (secret: string, now: number) => {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    let bits = '';
    for (const ch of secret.toUpperCase().replace(/=|\s|-/g, '')) {
      bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
    }
    const bytes: number[] = [];
    for (let i = 0; i + 8 <= bits.length; i += 8) {
      bytes.push(Number.parseInt(bits.slice(i, i + 8), 2));
    }
    const counter = Math.floor(now / 1000 / 30);
    const buf = Buffer.alloc(8);
    buf.writeBigUInt64BE(BigInt(counter));
    const digest = createHmac('sha1', Buffer.from(bytes)).update(buf).digest();
    const offset = digest[digest.length - 1] & 0x0f;
    const bin =
      ((digest[offset] & 0x7f) << 24) |
      ((digest[offset + 1] & 0xff) << 16) |
      ((digest[offset + 2] & 0xff) << 8) |
      (digest[offset + 3] & 0xff);
    return (bin % 1_000_000).toString().padStart(6, '0');
  };

  it('generates valid Base32 TOTP secret and verifies codes with drift', () => {
    const secret = service.generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]+$/);
    const now = 1_700_000_000_000;
    const code = computeTotp(secret, now);
    expect(service.verifyTotp(secret, code, now)).toBe(true);
    expect(service.verifyTotp(secret, code, now + 30_000)).toBe(true);
    expect(service.verifyTotp(secret, '000000', now)).toBe(false);
  });

  it('encrypts and decrypts TOTP secret using AES-256-GCM', () => {
    const secret = service.generateTotpSecret();
    const encrypted = service.encryptTotpSecret(secret);
    expect(encrypted.startsWith('v1.')).toBe(true);
    expect(service.decryptTotpSecret(encrypted)).toBe(secret);
  });

  it('consumes one-time recovery codes and rejects reuse', () => {
    const codes = service.generateRecoveryCodes(4);
    expect(codes).toHaveLength(4);
    const stored = JSON.stringify(codes.map((c) => service.hashRecoveryCode(c)));
    const remaining = service.consumeRecoveryCode(stored, codes[1]);
    expect(remaining).not.toBeNull();
    expect(remaining).toHaveLength(3);
    expect(
      service.consumeRecoveryCode(JSON.stringify(remaining), codes[1]),
    ).toBeNull();
  });

  it('builds Catherino otpauth provisioning URI', () => {
    const uri = service.buildProvisioningUri(
      'catherino.almacen@gmail.com',
      'JBSWY3DPEHPK3PXP',
    );
    expect(uri).toContain('otpauth://totp/');
    expect(uri).toContain('issuer=Catherino');
    expect(uri).toContain('secret=JBSWY3DPEHPK3PXP');
  });
});
