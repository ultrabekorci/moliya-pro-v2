import { describe, expect, it } from 'vitest';
import { safeAvatarUrl } from '../src/server/services/accounts';

describe('safeAvatarUrl', () => {
  it('oddiy https avatarni o‘tkazadi', () => {
    expect(safeAvatarUrl('https://t.me/i/userpic/320/ali.jpg')).toBe('https://t.me/i/userpic/320/ali.jpg');
    expect(safeAvatarUrl('https://lh3.googleusercontent.com/a/abc')).toBe(
      'https://lh3.googleusercontent.com/a/abc',
    );
  });

  it('Bot API fayl manzilini (ichida bot tokeni bor) rad etadi', () => {
    expect(safeAvatarUrl('https://api.telegram.org/file/bot123456:AAE-token/photos/file_0.jpg')).toBeNull();
  });

  it('https bo‘lmagan yoki buzuq qiymatni rad etadi', () => {
    for (const bad of [
      'http://t.me/a.jpg',
      'javascript:alert(1)',
      'data:image/png;base64,AAAA',
      'nimadir',
      '',
      null,
    ]) {
      expect(safeAvatarUrl(bad)).toBeNull();
    }
  });
});
