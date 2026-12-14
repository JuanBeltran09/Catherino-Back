import { Injectable } from '@nestjs/common';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

@Injectable()
export class PasswordService {
  async hash(password: string): Promise<string> {
    const salt = randomBytes(16).toString('hex');
    const derivedKey = await this.derive(password, salt);
    return `${salt}.${derivedKey.toString('hex')}`;
  }

  async verify(password: string, encodedHash: string): Promise<boolean> {
    const [salt, storedHash] = encodedHash.split('.');
    if (!salt || !storedHash) return false;

    const storedKey = Buffer.from(storedHash, 'hex');
    const derivedKey = await this.derive(password, salt);

    return (
      storedKey.length === derivedKey.length &&
      timingSafeEqual(storedKey, derivedKey)
    );
  }

  private derive(password: string, salt: string): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      scrypt(password, salt, 64, (error, key) => {
        if (error) reject(error);
        else resolve(key);
      });
    });
  }
}
