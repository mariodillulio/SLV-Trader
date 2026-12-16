// Core equity hours in New York. Source https://www.nyse.com/trade/hours-calendars
// For SLV entries we stop at the underlying close, even if a contract trades later.
const holidays = new Set([
  '2026-01-01','2026-01-19','2026-02-16','2026-04-03','2026-05-25','2026-06-19','2026-07-03','2026-09-07','2026-11-26','2026-12-25',
  '2027-01-01','2027-01-18','2027-02-15','2027-03-26','2027-05-31','2027-06-18','2027-07-05','2027-09-06','2027-11-25','2027-12-24',
  '2028-01-17','2028-02-21','2028-04-14','2028-05-29','2028-06-19','2028-07-04','2028-09-04','2028-11-23','2028-12-25'
]);
const shortDays = new Set(['2026-11-27','2026-12-24','2027-11-26','2028-07-03','2028-11-24']);

export function closeMinute(date) {
  const day = new Date(date + 'T00:00:00Z').getUTCDay();
  if (!(day >= 1 && day <= 5) || holidays.has(date)) return 0;
  return shortDays.has(date) ? 780 : 960;
}
