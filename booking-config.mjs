import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PROJECT_DIR = path.dirname(fileURLToPath(import.meta.url));

export const BOOKING_CONFIG_PATH = path.join(PROJECT_DIR, 'booking.config.json');

export function loadBookingConfig(configPath = BOOKING_CONFIG_PATH) {
    try {
        return JSON.parse(fs.readFileSync(configPath, 'utf8'));
    } catch (error) {
        throw new Error(`Could not load booking configuration at ${configPath}: ${error.message}`, {
            cause: error
        });
    }
}
