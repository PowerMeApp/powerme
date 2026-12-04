import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

export function pinTag(number, pin) {
  return createHash('sha256')
    .update(number + ':' + pin)
    .digest('hex')
    .slice(0, 20);
}

// Persist the terminal outcome before reporting it. Reconnection can replay it until acknowledged.
export class ReservationBook {
  constructor(file) {
    this.file = file;
    this.rows = file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
  }
  save() {
    if (!this.file) return;
    writeFileSync(this.file + '.tmp', JSON.stringify(this.rows), { mode: 0o600 });
    renameSync(this.file + '.tmp', this.file);
  }
  active(gun) {
    return this.rows.find((r) => r.gun === gun && !r.outcome);
  }
  reserve(gun, number, tag, expires, now) {
    if (!Number.isFinite(expires) || expires <= now || this.active(gun)) return false;
    this.rows.push({ gun, number, tag, expires, attempts: 0 });
    this.save();
    return true;
  }
  finish(row, outcome, at, cancelActionId) {
    if (row.outcome) return;
    Object.assign(row, { outcome, at, ...(cancelActionId ? { cancelActionId } : {}) });
    this.save();
  }
  checkIn(gun, pin, now) {
    const r = this.active(gun);
    if (!r || now >= r.expires || r.attempts >= 5 || !/^\d{6}$/.test(pin)) return false;
    if (!timingSafeEqual(Buffer.from(r.tag), Buffer.from(pinTag(r.number, pin)))) {
      r.attempts++;
      this.save();
      return false;
    }
    this.finish(r, 'arrived', now);
    return true;
  }
  acknowledge(number) {
    this.rows = this.rows.filter((r) => r.number !== number);
    this.save();
  }
}
