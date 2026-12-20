const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const dateFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  dateStyle: 'short',
  timeStyle: 'short'
});

export function formatDateTime(iso) {
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? dateFormatter.format(date) : '';
}

export function formatRemaining(dueAtIso, now = Date.now()) {
  const due = Date.parse(dueAtIso);
  const current = now instanceof Date ? now.getTime() : now;
  if (!Number.isFinite(due) || !Number.isFinite(current)) {
    return { overdue: false, text: '' };
  }

  const overdue = current > due;
  const difference = Math.abs(due - current);
  let amount;
  let unit;
  if (difference < HOUR_MS) {
    amount = Math.max(1, Math.ceil(difference / MINUTE_MS));
    unit = 'phút';
  } else if (difference < 48 * HOUR_MS) {
    amount = Math.ceil(difference / HOUR_MS);
    unit = 'giờ';
  } else {
    amount = Math.ceil(difference / DAY_MS);
    unit = 'ngày';
  }

  return {
    overdue,
    text: `${overdue ? 'Quá hạn' : 'Còn'} ${amount} ${unit}`
  };
}
