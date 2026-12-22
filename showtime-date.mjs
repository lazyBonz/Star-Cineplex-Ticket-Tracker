const MONTHS = new Map([
    ['jan', 0],
    ['feb', 1],
    ['mar', 2],
    ['apr', 3],
    ['may', 4],
    ['jun', 5],
    ['jul', 6],
    ['aug', 7],
    ['sep', 8],
    ['oct', 9],
    ['nov', 10],
    ['dec', 11],
]);
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DATE_LABEL_PATTERN = /^(?:(today|tomorrow|mon|tue|wed|thu|fri|sat|sun)\s+)?(\d{1,2})\s+([a-z]{3,9})$/i;

function pad(value) {
    return String(value).padStart(2, '0');
}

function startOfDay(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function formatIsoDate(date) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function formatReadableDate(date) {
    return `${date.getDate()} ${MONTH_NAMES[date.getMonth()]} ${date.getFullYear()}`;
}

export function parseIsoDate(value) {
    if (typeof value !== 'string') return null;
    const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return null;

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(year, month - 1, day);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
        return null;
    }
    return date;
}

export function parseDateLabel(label, now = new Date()) {
    if (typeof label !== 'string') return null;
    const match = label.trim().replace(/\s+/g, ' ').match(DATE_LABEL_PATTERN);
    if (!match) return null;

    const token = (match[1] || '').toLowerCase();
    const day = Number(match[2]);
    const month = MONTHS.get(match[3].slice(0, 3).toLowerCase());
    if (month === undefined || day < 1 || day > 31) return null;

    if (token === 'today' || token === 'tomorrow') {
        const base = startOfDay(now);
        return new Date(base.getFullYear(), base.getMonth(), base.getDate() + (token === 'tomorrow' ? 1 : 0));
    }

    const build = (year) => {
        const date = new Date(year, month, day);
        return date.getMonth() === month && date.getDate() === day ? date : null;
    };
    const year = now.getFullYear();
    const candidates = [year - 1, year, year + 1].map(build).filter(Boolean);
    if (candidates.length === 0) return null;

    return candidates.sort((a, b) => Math.abs(a - now) - Math.abs(b - now))[0];
}

export function isDateLabelOnOrAfter(label, startDate, now = new Date()) {
    if (!startDate) return true;
    const parsed = parseDateLabel(label, now);
    if (!parsed) return true;
    return startOfDay(parsed).getTime() >= startOfDay(startDate).getTime();
}

export function loadShowtimeStartDate(env = process.env) {
    const raw = typeof env.SHOWTIME_START_DATE === 'string' ? env.SHOWTIME_START_DATE.trim() : '';
    if (!raw) {
        return { date: null, isoDate: '', label: 'Any date', error: null };
    }

    const date = parseIsoDate(raw);
    if (!date) {
        return {
            date: null,
            isoDate: '',
            label: 'Any date',
            error: `Invalid SHOWTIME_START_DATE "${raw}". Expected YYYY-MM-DD.`,
        };
    }

    return { date, isoDate: formatIsoDate(date), label: formatReadableDate(date), error: null };
}
