import { Injectable } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';

/**
 * argon2id with OWASP-recommended parameters (19 MiB, t=2, p=1).
 * A fixed dummy hash is verified for unknown accounts so response time does
 * not reveal whether an email is registered.
 */
@Injectable()
export class PasswordService {
  private static readonly options = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;
  private dummyHash?: Promise<string>;

  hash(password: string): Promise<string> {
    return hash(password, PasswordService.options);
  }

  async verify(passwordHash: string | null, password: string): Promise<boolean> {
    if (!passwordHash) {
      this.dummyHash ??= this.hash('minglo-dummy-password-for-timing');
      await verify(await this.dummyHash, password).catch(() => false);
      return false;
    }
    return verify(passwordHash, password).catch(() => false);
  }
}
