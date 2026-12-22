const DEFAULT_BURST = Object.freeze({
    enabled:false,
    start: '18:00',
    end: '19:00',
    intervalMinutes: 0.15,
});

export function parseClockToMinutes(value) {
    if (typeof value !== 'string') return null;
    const match = value.trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!match) return null;

    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
    return hours * 60 + minutes;
}

export function formatClock(minutes) {
    const hours = String(Math.floor(minutes / 60)).padStart(2, '0');
    const remainder = String(minutes % 60).padStart(2, '0');
    return `${hours}:${remainder}`;
}

export function loadBurstConfig(env = process.env) {
    const enabled = String(env.BURST_WINDOW_ENABLED ?? DEFAULT_BURST.enabled).toLowerCase() !== 'false';
    const rawStart = env.BURST_WINDOW_START || DEFAULT_BURST.start;
    const rawEnd = env.BURST_WINDOW_END || DEFAULT_BURST.end;
    const rawInterval = env.BURST_INTERVAL_MINUTES ?? String(DEFAULT_BURST.intervalMinutes);

    const startMinutes = parseClockToMinutes(rawStart);
    const endMinutes = parseClockToMinutes(rawEnd);
    const intervalMinutes = Number(rawInterval);

    let error = null;
    if (startMinutes === null) {
        error = `Invalid BURST_WINDOW_START "${rawStart}". Expected HH:MM.`;
    } else if (endMinutes === null) {
        error = `Invalid BURST_WINDOW_END "${rawEnd}". Expected HH:MM.`;
    } else if (endMinutes <= startMinutes) {
        error = 'BURST_WINDOW_END must be later than BURST_WINDOW_START.';
    } else if (!Number.isFinite(intervalMinutes) || intervalMinutes < 0.05 || intervalMinutes > 30) {
        error = `Invalid BURST_INTERVAL_MINUTES "${rawInterval}". Expected 0.05 to 30.`;
    }

    return {
        enabled: enabled && !error,
        startMinutes: startMinutes ?? parseClockToMinutes(DEFAULT_BURST.start),
        endMinutes: endMinutes ?? parseClockToMinutes(DEFAULT_BURST.end),
        intervalMinutes: Number.isFinite(intervalMinutes) && intervalMinutes >= 0.05 && intervalMinutes <= 30
            ? intervalMinutes
            : DEFAULT_BURST.intervalMinutes,
        error,
    };
}

export function isBurstActive(config, now = new Date()) {
    if (!config || !config.enabled) return false;

    const minutes = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
    return minutes >= config.startMinutes && minutes < config.endMinutes;
}

export function getScheduleDelay(config, intervalMinutes, now = new Date()) {
    const baseMs = intervalMinutes * 60_000;
    if (!config || !config.enabled) return { delayMs: baseMs, burst: false };

    const nowMinutes = now.getHours() * 60 +
        now.getMinutes() +
        now.getSeconds() / 60 +
        now.getMilliseconds() / 60_000;

    if (nowMinutes < config.startMinutes) {
        const untilStartMs = (config.startMinutes - nowMinutes) * 60_000;
        if (untilStartMs <= baseMs) {
            return { delayMs: Math.max(1_000, Math.round(untilStartMs)), burst: false };
        }
        return { delayMs: baseMs, burst: false };
    }

    if (nowMinutes < config.endMinutes) {
        return { delayMs: Math.min(baseMs, config.intervalMinutes * 60_000), burst: true };
    }

    return { delayMs: baseMs, burst: false };
}
