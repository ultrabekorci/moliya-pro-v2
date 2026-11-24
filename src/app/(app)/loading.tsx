/**
 * Sahifalar orasida o'tishda — yangi sahifa ma'lumoti kelguncha skelet.
 * Next uni darhol ko'rsatadi, foydalanuvchi oq ekranni kutib turmaydi.
 */
export default function Loading() {
  const line = (width: string | number, height = 10) => (
    <span className="skeleton" style={{ width, height }} />
  );
  return (
    <div className="page-skeleton" role="status" aria-label="Yuklanmoqda…">
      <div className="page-skeleton__head">
        {line(200, 26)}
        {line(320, 12)}
      </div>
      <div className="page-skeleton__grid">
        {[0, 1].map((key) => (
          <div className="skeleton-card" key={key}>
            <div className="skeleton-card__head">
              {line(180, 16)}
              {line(260, 10)}
            </div>
            <div className="skeleton-card__body">
              <span className="skeleton" style={{ height: 120, borderRadius: 10 }} />
              <div className="skeleton-lines">
                {line('100%')}
                {line('96%')}
                {line('70%')}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
