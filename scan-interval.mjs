export function parseScanInterval(value) {
    if (value === '0.15' || value === '0.5') return Number(value);
    if (!/^\d+$/.test(value)) return null;

    const minutes = Number(value);
    return minutes >= 1 && minutes <= 30 ? minutes : null;
}
