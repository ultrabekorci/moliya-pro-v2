/**
 * Parol xeshlash — Node'ning o'rnatilgan `scrypt` funksiyasi bilan.
 *
 * `scrypt` xotira talab qiladigan KDF: GPU bilan tez tanlab bo'lmaydi.
 * bcrypt/argon2 dan farqli o'laroq u Node yadrosida bor, ya'ni Vercel'da
 * kompilatsiya qilinadigan native modul kerak emas.
 *
 * Saqlash formati: `scrypt$N$r$p$<salt-base64>$<hash-base64>`
 * Parametrlar xesh ichida saqlanadi — kelajakda ularni oshirsak, eski
 * parollar ishlashda davom etadi.
 */

import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback) as (
  password: string | Buffer,
  salt: string | Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;

const PARAMS = { N: 2 ** 15, r: 8, p: 1 } as const;
const KEY_LENGTH = 64;
const SALT_LENGTH = 16;

function maxmem(N: number, r: number): number {
  // Node standarti 32 MB; N=32768, r=8 uchun ~34 MB kerak bo'ladi.
  return 256 * N * r * 2;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_LENGTH);
  const derived = await scrypt(password.normalize('NFKC'), salt, KEY_LENGTH, {
    ...PARAMS,
    maxmem: maxmem(PARAMS.N, PARAMS.r),
  });
  return [
    'scrypt',
    PARAMS.N,
    PARAMS.r,
    PARAMS.p,
    salt.toString('base64'),
    derived.toString('base64'),
  ].join('$');
}

/**
 * Parolni tekshiradi. Xesh buzuq bo'lsa ham `false` qaytaradi — istisno
 * tashlamaydi, aks holda javob turi bo'yicha ma'lumot sizib chiqishi mumkin.
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  try {
    const parts = stored.split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;

    const N = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    const salt = Buffer.from(parts[4] ?? '', 'base64');
    const expected = Buffer.from(parts[5] ?? '', 'base64');

    if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p)) return false;
    if (salt.length === 0 || expected.length === 0) return false;

    const derived = await scrypt(password.normalize('NFKC'), salt, expected.length, {
      N,
      r,
      p,
      maxmem: maxmem(N, r),
    });
    return derived.length === expected.length && timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

/** Saqlangan xesh joriy parametrlardan zaifroqmi (qayta xeshlash kerakmi). */
export function needsRehash(stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return true;
  return Number(parts[1]) < PARAMS.N || Number(parts[2]) < PARAMS.r;
}
