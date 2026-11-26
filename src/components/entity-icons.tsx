/**
 * Kategoriya va hisoblar uchun ikonkalar.
 *
 * Kategoriya ikonkasini foydalanuvchi tanlaydi; tanlanmagan bo'lsa nomiga
 * qarab avtomatik topiladi («Oylik» → odamlar, «Ijara» → bino…), hech
 * narsaga mos kelmasa — umumiy yorliq. Hisoblar ikonkasi turi va valyutasidan.
 */

import { Icon } from './icons';
import type { IconName } from './icons';

/** Tanlash mumkin bo'lgan kategoriya ikonkalari (tartib — tanlash oynasida). */
export const CATEGORY_ICON_CHOICES: readonly { icon: IconName; label: string }[] = [
  { icon: 'tag', label: 'Umumiy' },
  { icon: 'users', label: 'Oylik / xodimlar' },
  { icon: 'building', label: 'Ijara / ofis' },
  { icon: 'package', label: 'Tovar / xarid' },
  { icon: 'zap', label: 'Kommunal' },
  { icon: 'utensils', label: 'Ovqat / oshxona' },
  { icon: 'car', label: 'Transport' },
  { icon: 'landmark', label: 'Soliq / bank' },
  { icon: 'wallet', label: 'Avans' },
  { icon: 'megaphone', label: 'Reklama' },
  { icon: 'wrench', label: 'Ta’mirlash' },
  { icon: 'smartphone', label: 'Aloqa / internet' },
  { icon: 'receipt', label: 'To‘lovlar' },
  { icon: 'briefcase', label: 'Xizmatlar' },
  { icon: 'home', label: 'Uy / xo‘jalik' },
  { icon: 'heart', label: 'Sog‘liq / xayriya' },
  { icon: 'gift', label: 'Sovg‘a / bonus' },
];

const CATEGORY_ICON_SET = new Set<string>(CATEGORY_ICON_CHOICES.map((item) => item.icon));

export function isCategoryIcon(value: unknown): value is IconName {
  return typeof value === 'string' && CATEGORY_ICON_SET.has(value);
}

const CATEGORY_KEYWORDS: [RegExp, IconName][] = [
  [/oylik|maosh|ish haqi|xodim|zarplat|ishchi/i, 'users'],
  [/avans/i, 'wallet'],
  [/ijara|arenda|ofis|bino/i, 'building'],
  [/tovar|xarid|mahsulot|material|zakup/i, 'package'],
  [/kommunal|svet|elektr|gaz|suv|issiqlik/i, 'zap'],
  [/oshxona|ovqat|tushlik|kafe|choy|non/i, 'utensils'],
  [/transport|yo.?l|benzin|taksi|yoqilg|mashina|dostav|yetkaz/i, 'car'],
  [/soliq|nalog|bank|komissiya|kredit|foiz/i, 'landmark'],
  [/reklama|marketing|smm/i, 'megaphone'],
  [/ta.?mir|remont|usta|jihoz/i, 'wrench'],
  [/aloqa|internet|telefon|mobil/i, 'smartphone'],
  [/xizmat|servis|buxgalter|yurist/i, 'briefcase'],
  [/uy|xo.?jalik|tozalik/i, 'home'],
  [/xayriya|sog.?liq|dori|tibbiy/i, 'heart'],
  [/sovg|bonus|mukofot|bayram/i, 'gift'],
  [/to.?lov|jarima|hisob/i, 'receipt'],
];

export function categoryIconOf(category: { name: string; icon?: string | null } | null | undefined): IconName {
  if (category?.icon && isCategoryIcon(category.icon)) return category.icon;
  const name = category?.name ?? '';
  for (const [pattern, icon] of CATEGORY_KEYWORDS) if (pattern.test(name)) return icon;
  return 'tag';
}

/** Hisob ikonkasi: naqd — banknota, bank — bino, P2P/ilovalar — telefon, karta — karta, dollar — $. */
export function accountIconOf(account: { name: string; currency?: string } | null | undefined): IconName {
  const name = account?.name ?? '';
  if (account?.currency && account.currency.toUpperCase() === 'USD') return 'dollar';
  if (/dollar|usd|\$/i.test(name)) return 'dollar';
  if (/naqd|kassa|cash/i.test(name)) return 'banknote';
  if (/p2p|click|payme|apelsin|uzum|ilova|perevod|o.?tkazma/i.test(name)) return 'smartphone';
  if (/uzcard|humo|visa|master|plastik|karta|card/i.test(name)) return 'card';
  if (/bank|hisob raqam|perechis|r\/s/i.test(name)) return 'landmark';
  return 'wallet';
}

export function CategoryIcon({ category, size = 16 }: { category: { name: string; icon?: string | null } | null | undefined; size?: number }) {
  return <Icon name={categoryIconOf(category)} size={size} />;
}

export function AccountIcon({ account, size = 16 }: { account: { name: string; currency?: string } | null | undefined; size?: number }) {
  return <Icon name={accountIconOf(account)} size={size} />;
}
