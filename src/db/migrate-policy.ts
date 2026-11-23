/**
 * Deploy paytida migratsiya qo'llansinmi.
 *
 * Vercel preview deploylari odatda production bilan BIR XIL `DATABASE_URL` ni
 * oladi. Agar build har safar migratsiya qo'llasa, birlashtirilmagan branch
 * sxemasi production bazaga tushib qoladi — va drizzle faqat vaqt tamg'asiga
 * qaraydi, ya'ni keyin `main` ga tushgan eskiroq migratsiya o'tkazib
 * yuborilishi mumkin. Shuning uchun avtomatik yo'lda (`--soft`) faqat
 * production deploy migratsiya qiladi.
 *
 * Preview'ga alohida baza ulangan bo'lsa, `MIGRATE_ON_PREVIEW=1` bilan yoqiladi.
 * Qo'lda ishga tushirilganda (`npm run db:migrate`) hech narsa cheklanmaydi.
 */
export function migrationSkipReason(env: Record<string, string | undefined>, soft: boolean): string | null {
  if (!soft) return null;
  const vercelEnv = env.VERCEL_ENV;
  if (!vercelEnv || vercelEnv === 'production') return null;
  if (env.MIGRATE_ON_PREVIEW === '1') return null;
  return (
    `Vercel «${vercelEnv}» muhiti — migratsiyalar faqat production deployda qo'llanadi. ` +
    `Preview'ga alohida baza ulangan bo'lsa MIGRATE_ON_PREVIEW=1 qo'ying.`
  );
}
