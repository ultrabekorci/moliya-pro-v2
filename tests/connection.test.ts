import { describe, expect, it } from 'vitest';
import { normalizeConnectionString } from '../src/db/index';

describe('normalizeConnectionString', () => {
  it('Neon panelidan nusxalangan satrdan `channel_binding` ni olib tashlaydi', () => {
    // Bu parametr bilan drayver ishlamaydi:
    // `unrecognized configuration parameter "channel_binding"`
    const raw = 'postgresql://user:pw@ep-x.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require';
    const result = normalizeConnectionString(raw);
    expect(result).not.toContain('channel_binding');
    expect(result).toContain('sslmode=require');
  });

  it('kerakli parametrlarni saqlaydi', () => {
    const raw = 'postgresql://u:p@host/db?sslmode=require&options=endpoint%3Dep-x&application_name=moliya';
    const result = normalizeConnectionString(raw);
    expect(result).toContain('sslmode=require');
    expect(result).toContain('application_name=moliya');
    expect(result).toContain('endpoint');
  });

  it('boshqa xizmatlarning ortiqcha parametrlarini ham tozalaydi', () => {
    const raw = 'postgresql://u:p@host/db?pgbouncer=true&connection_limit=1&sslmode=require';
    const result = normalizeConnectionString(raw);
    expect(result).not.toContain('pgbouncer');
    expect(result).not.toContain('connection_limit');
    expect(result).toContain('sslmode=require');
  });

  it('parametrsiz satrni o‘zgartirmaydi', () => {
    const raw = 'postgresql://postgres:pw@localhost:5432/moliya';
    expect(normalizeConnectionString(raw)).toBe(raw);
  });

  it('noto‘g‘ri satrni o‘zi qaytaradi (xatoni drayver aytadi)', () => {
    expect(normalizeConnectionString('bu-url-emas')).toBe('bu-url-emas');
  });
});
