import type { Db } from '../../src/db/db.module.js';
import { DriverAccounts } from '../../src/driver/driver-account.js';
import type { DriverApiConfig } from '../../src/driver/driver-auth.js';
import { RegistrationOtp } from '../../src/driver/registration-otp.js';

export function registrationInbox(db: Db, config: DriverApiConfig) {
  let now = Date.now();
  const inbox = new Map<string, string>();
  const otp = new RegistrationOtp(
    async (email, code) => {
      inbox.set(email, code);
    },
    () => now,
  );
  return {
    accounts: new DriverAccounts(db, config, undefined, undefined, otp),
    inbox,
    async code(raw: string) {
      const email = raw.trim().toLowerCase();
      now += 61_000;
      await otp.request(email, email);
      return inbox.get(email)!;
    },
  };
}
