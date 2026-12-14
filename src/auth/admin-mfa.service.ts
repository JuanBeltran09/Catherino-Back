import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';
import * as QRCode from 'qrcode';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_PERIOD_SECONDS = 30;
const TOTP_DIGITS = 6;

@Injectable()
export class AdminMfaService {
  constructor(private readonly config: ConfigService) {}

  generateTotpSecret(): string {
    return this.encodeBase32(randomBytes(20));
  }

  buildProvisioningUri(accountLabel: string, secret: string): string {
    const issuer = 'Catherino';
    const label = encodeURIComponent(`${issuer}:${accountLabel}`);
    return (
      `otpauth://totp/${label}` +
      `?secret=${secret}` +
      `&issuer=${encodeURIComponent(issuer)}` +
      `&algorithm=SHA1` +
      `&digits=${TOTP_DIGITS}` +
      `&period=${TOTP_PERIOD_SECONDS}`
    );
  }

  async generateQrDataUrl(provisioningUri: string): Promise<string> {
    return QRCode.toDataURL(provisioningUri, {
      width: 280,
      margin: 1,
      errorCorrectionLevel: 'M',
    });
  }

  verifyTotp(secret: string, code: string, now = Date.now()): boolean {
    if (!/^\d{6}$/.test(code)) return false;
    const counter = Math.floor(now / 1000 / TOTP_PERIOD_SECONDS);
    const supplied = Buffer.from(code);
    for (const drift of [-1, 0, 1]) {
      const expected = Buffer.from(this.totpAtCounter(secret, counter + drift));
      if (
        expected.length === supplied.length &&
        timingSafeEqual(expected, supplied)
      ) {
        return true;
      }
    }
    return false;
  }

  encryptTotpSecret(secret: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.getEncryptionKey(), iv);
    const ciphertext = Buffer.concat([
      cipher.update(secret, 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return [
      'v1',
      iv.toString('base64url'),
      tag.toString('base64url'),
      ciphertext.toString('base64url'),
    ].join('.');
  }

  decryptTotpSecret(encrypted: string): string {
    const [version, ivValue, tagValue, ciphertextValue] = encrypted.split('.');
    if (version !== 'v1' || !ivValue || !tagValue || !ciphertextValue) {
      throw new Error('El secreto MFA cifrado no es válido.');
    }
    const decipher = createDecipheriv(
      'aes-256-gcm',
      this.getEncryptionKey(),
      Buffer.from(ivValue, 'base64url'),
    );
    decipher.setAuthTag(Buffer.from(tagValue, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertextValue, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  }

  generateRecoveryCodes(amount = 8): string[] {
    return Array.from(
      { length: amount },
      () =>
        `${randomBytes(4).toString('hex').toUpperCase()}-${randomBytes(4).toString('hex').toUpperCase()}`,
    );
  }

  hashRecoveryCode(code: string): string {
    return createHmac('sha256', this.getEncryptionKey())
      .update(code.replace(/\s/g, '').toUpperCase())
      .digest('hex');
  }

  consumeRecoveryCode(
    storedHashesJson: string | null,
    code: string,
  ): string[] | null {
    const normalized = code.trim().toUpperCase();
    if (!/^[A-F0-9]{8}-[A-F0-9]{8}$/.test(normalized)) return null;

    let parsed: unknown;
    try {
      parsed = JSON.parse(storedHashesJson ?? '[]');
    } catch {
      return null;
    }
    const storedHashes = Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === 'string')
      : [];

    const supplied = Buffer.from(this.hashRecoveryCode(normalized), 'hex');
    const matchedIndex = storedHashes.findIndex((candidate) => {
      const candidateBuf = Buffer.from(candidate, 'hex');
      return (
        candidateBuf.length === supplied.length &&
        timingSafeEqual(candidateBuf, supplied)
      );
    });

    if (matchedIndex < 0) return null;
    return storedHashes.filter((_, index) => index !== matchedIndex);
  }

  generateInviteCode(): string {
    return randomInt(100000, 1_000_000).toString();
  }

  hashInviteCode(code: string): string {
    return createHash('sha256').update(code.trim()).digest('hex');
  }

  verifyInviteCode(storedHash: string | null, suppliedCode: string): boolean {
    if (!storedHash) return false;
    const storedBuf = Buffer.from(storedHash, 'hex');
    const suppliedBuf = Buffer.from(this.hashInviteCode(suppliedCode), 'hex');
    return (
      storedBuf.length === suppliedBuf.length &&
      timingSafeEqual(storedBuf, suppliedBuf)
    );
  }

  private getEncryptionKey(): Buffer {
    const raw = this.config.get<string>('ADMIN_MFA_ENCRYPTION_KEY')?.trim();
    if (!raw) {
      throw new Error(
        'ADMIN_MFA_ENCRYPTION_KEY no está configurado en el servidor.',
      );
    }
    const normalized = raw.replace(/-/g, '+').replace(/_/g, '/');
    const padding = '='.repeat((4 - (normalized.length % 4)) % 4);
    const key = Buffer.from(normalized + padding, 'base64');
    if (key.length !== 32) {
      throw new Error(
        'ADMIN_MFA_ENCRYPTION_KEY debe contener exactamente 32 bytes en base64.',
      );
    }
    return key;
  }

  private encodeBase32(input: Buffer): string {
    let bits = '';
    for (const byte of input) bits += byte.toString(2).padStart(8, '0');
    let output = '';
    for (let offset = 0; offset < bits.length; offset += 5) {
      const chunk = bits.slice(offset, offset + 5).padEnd(5, '0');
      output += BASE32_ALPHABET[Number.parseInt(chunk, 2)];
    }
    return output;
  }

  private decodeBase32(value: string): Buffer {
    const normalized = value.toUpperCase().replace(/=|\s|-/g, '');
    let bits = '';
    for (const character of normalized) {
      const index = BASE32_ALPHABET.indexOf(character);
      if (index < 0) throw new Error('Secreto TOTP inválido.');
      bits += index.toString(2).padStart(5, '0');
    }
    const bytes: number[] = [];
    for (let offset = 0; offset + 8 <= bits.length; offset += 8) {
      bytes.push(Number.parseInt(bits.slice(offset, offset + 8), 2));
    }
    return Buffer.from(bytes);
  }

  private totpAtCounter(secret: string, counter: number): string {
    const counterBuffer = Buffer.alloc(8);
    counterBuffer.writeBigUInt64BE(BigInt(counter));
    const digest = createHmac('sha1', this.decodeBase32(secret))
      .update(counterBuffer)
      .digest();
    const offset = (digest[digest.length - 1] ?? 0) & 0x0f;
    const binary =
      (((digest[offset] ?? 0) & 0x7f) << 24) |
      (((digest[offset + 1] ?? 0) & 0xff) << 16) |
      (((digest[offset + 2] ?? 0) & 0xff) << 8) |
      ((digest[offset + 3] ?? 0) & 0xff);
    return (binary % 10 ** TOTP_DIGITS)
      .toString()
      .padStart(TOTP_DIGITS, '0');
  }
}
