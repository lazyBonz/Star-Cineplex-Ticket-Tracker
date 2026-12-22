import { createServer } from 'node:http';
import { openStarCineplexBookingUrl, validateStarCineplexBookingUrl } from './chrome-handoff.mjs';
import { loadBookingConfig } from './booking-config.mjs';
import { buildSeatBlockPriority } from './seat-priority.mjs';

const BRIDGE_HOST = '127.0.0.1';
const BRIDGE_PORT = 43127;
const RESULT_TIMEOUT_MS = 6 * 60_000;

function startBookingBridge(bookingConfig) {
    let resolveResult;
    let rejectResult;
    const result = new Promise((resolve, reject) => {
        resolveResult = resolve;
        rejectResult = reject;
    });

    const server = createServer((request, response) => {
        if (request.method === 'GET' && request.url === '/booking-config') {
            response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
            response.end(JSON.stringify(bookingConfig));
            return;
        }

        if (request.method === 'POST' && request.url === '/booking-result') {
            let body = '';
            request.setEncoding('utf8');
            request.on('data', (chunk) => {
                body += chunk;
                if (body.length > 16384) {
                    response.writeHead(413);
                    response.end();
                    rejectResult(new Error('Seat-selection result exceeded the allowed size'));
                    server.close();
                }
            });
            request.on('end', () => {
                if (response.writableEnded) return;
                try {
                    const payload = JSON.parse(body);
                    if (payload.success === true && Array.isArray(payload.seats) && payload.seats.length > 0) {
                        resolveResult(payload);
                    } else {
                        rejectResult(new Error(payload.error || 'The Chrome extension could not select seats'));
                    }
                    response.writeHead(200, { 'Content-Type': 'application/json' });
                    response.end('{"received":true}');
                } catch (error) {
                    response.writeHead(400);
                    response.end();
                    rejectResult(new Error(`Invalid seat-selection result: ${error.message}`, { cause: error }));
                }
            });
            return;
        }

        response.writeHead(404);
        response.end();
    });

    const listening = new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(BRIDGE_PORT, BRIDGE_HOST, resolve);
    });

    return { server, result, listening };
}

/**
 * Open a matched showtime in regular Chrome and wait for the seat extension to act.
 * The extension reads the local seat preferences and selects seats only; checkout
 * and payment are always left to the user.
 */
export async function autoBookTickets(bookingUrl, movieInfo) {
    const validatedUrl = validateStarCineplexBookingUrl(bookingUrl);
    const bookingConfig = loadBookingConfig();
    const blockPriority = buildSeatBlockPriority(bookingConfig);
    const servedConfig = blockPriority
        ? { ...bookingConfig, block_priority: blockPriority }
        : bookingConfig;
    const bridge = startBookingBridge(servedConfig);
    let timeout;

    try {
        await bridge.listening;
        console.log(`Opening ${movieInfo.title} in your regular Chrome profile.`);
        console.log('The seat-selection extension will select the configured seats once the seat map is ready.');
        console.log('If Cloudflare verification appears, complete it in Chrome; the extension waits before selecting seats.');
        await openStarCineplexBookingUrl(validatedUrl);

        const timedOut = new Promise((_, reject) => {
            timeout = setTimeout(
                () => reject(new Error('Timed out waiting for the Chrome seat-selection extension. Complete Cloudflare verification in Chrome and keep the seat page open.')),
                RESULT_TIMEOUT_MS
            );
        });
        const result = await Promise.race([bridge.result, timedOut]);
        console.log(`Selected seats: ${result.seats.join(', ')}`);
        console.log('Review the seats and complete checkout/payment manually in Chrome.');

        return {
            seats: result.seats,
            movie: movieInfo.title,
            branch: movieInfo.branch,
            date: movieInfo.date,
            time: movieInfo.time,
            url: validatedUrl
        };
    } catch (error) {
        console.error(`Seat auto-selection failed: ${error.message}`);
        throw error;
    } finally {
        if (timeout) clearTimeout(timeout);
        if (bridge.server.listening) {
            await new Promise((resolve) => bridge.server.close(resolve));
        }
    }
}
