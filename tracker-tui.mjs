import { chromium } from 'playwright';
import dotenv from 'dotenv';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import { validateStarCineplexBookingUrl } from './chrome-handoff.mjs';
import { autoBookTickets } from './auto-book.mjs';
import { parseScanInterval } from './scan-interval.mjs';
import { formatClock, getScheduleDelay, isBurstActive, loadBurstConfig } from './burst-window.mjs';
import { loadShowtimeWindow } from './showtime-window.mjs';
import { loadShowtimeStartDate } from './showtime-date.mjs';
import { SETTINGS_PATH, loadTrackerSettings, saveTrackerSettings } from './tracker-settings.mjs';
import {
    fetchNowShowingMovies as fetchNowShowingMovieLinks,
    fetchComingSoonTitles,
    findNextAvailableShowtimes,
    movieMatches,
} from './showtime-checker.mjs';

const ENV_FILE = './.env';
const DASHBOARD_PORT = 3000;
const CLI_ARGS = new Set(process.argv.slice(2));
const FORCE_RESUME = CLI_ARGS.has('--resume');
const FORCE_NEW = CLI_ARGS.has('--new') || CLI_ARGS.has('--setup');

function loadEnvFile() {
    if (!fs.existsSync(ENV_FILE)) return;
    const values = dotenv.parse(fs.readFileSync(ENV_FILE, 'utf8'));
    for (const key of [
        'TG_BOT_TOKEN',
        'TG_CHAT_ID',
        'DISCORD_WEBHOOK',
        'WA_ACCESS_TOKEN',
        'WA_PHONE_NUMBER_ID',
        'WA_TO_NUMBER',
        'WA_TO_NUMBER_2',
        'WA_TO_NUMBER_3',
        'BURST_WINDOW_ENABLED',
        'BURST_WINDOW_START',
        'BURST_WINDOW_END',
        'BURST_INTERVAL_MINUTES',
        'SHOWTIME_TARGET_TIME',
        'SHOWTIME_START_DATE',
        'MATCH_SOUND_PATH',
    ]) {
        if (!process.env[key] && values[key]) process.env[key] = values[key];
    }
}

function saveEnvFile(creds) {
    const preservedLines = fs.existsSync(ENV_FILE)
        ? fs.readFileSync(ENV_FILE, 'utf8').split(/\r?\n/).filter((line) => /^\s*(EMAIL|PASSWORD|BURST_[A-Z_]+|SHOWTIME_[A-Z_]+|MATCH_SOUND_PATH)\s*=/.test(line))
        : [];
    const content = [
        '# --- Star Cineplex sign-in ---',
        ...preservedLines,
        '',
        '# --- Telegram ---',
        `TG_BOT_TOKEN=${creds.telegramBotToken || ''}`,
        `TG_CHAT_ID=${creds.telegramChatId || ''}`,
        '',
        '# --- Discord ---',
        `DISCORD_WEBHOOK=${creds.discordWebhook || ''}`,
        '',
        '# --- WhatsApp (Meta API) ---',
        `WA_ACCESS_TOKEN=${creds.whatsappAccessToken || ''}`,
        `WA_PHONE_NUMBER_ID=${creds.whatsappPhoneNumberId || ''}`,
        `WA_TO_NUMBER=${creds.whatsappToNumber || ''}`,
        `WA_TO_NUMBER_2=${creds.whatsappToNumber2 || ''}`,
        `WA_TO_NUMBER_3=${creds.whatsappToNumber3 || ''}`,
        '',
    ].join('\n');
    fs.writeFileSync(ENV_FILE, content, 'utf8');
}

loadEnvFile();

const BURST = loadBurstConfig();
const CONFIGURED_SHOWTIME_WINDOW = loadShowtimeWindow();
const SHOWTIME_START = loadShowtimeStartDate();
// Hardcoded scan window: every showtime from 10:00 AM up to midnight.
const SHOWTIME_WINDOW = Object.freeze({
    ...CONFIGURED_SHOWTIME_WINDOW,
    startMinutes: 10 * 60,
    endMinutes: 24 * 60,
    label: '10:00 AM–12:00 AM',
    error: null,
});
const MATCH_SOUND_PATH = process.env.MATCH_SOUND_PATH || '';
const MATCH_SOUND_SCRIPT_PATH = fileURLToPath(new URL('./play-match-sound.ps1', import.meta.url));

const CONFIG = {
    comingSoonUrl: 'https://starcineplex.com/movies?status=coming-soon',
    nowShowingUrl: 'https://starcineplex.com/movies?status=now-showing',
    showtimesUrl: 'https://starcineplex.com/showtimes',
};

const CREDS = {
    telegramBotToken: process.env.TG_BOT_TOKEN || '',
    telegramChatId: process.env.TG_CHAT_ID || '',
    discordWebhook: process.env.DISCORD_WEBHOOK || '',
    whatsappAccessToken: process.env.WA_ACCESS_TOKEN || '',
    whatsappPhoneNumberId: process.env.WA_PHONE_NUMBER_ID || '',
    whatsappToNumber: process.env.WA_TO_NUMBER || '',
    whatsappToNumber2: process.env.WA_TO_NUMBER_2 || '',
    whatsappToNumber3: process.env.WA_TO_NUMBER_3 || '',
};

const BRANCHES = [
    { name: 'Bashundhara Shopping Mall, Panthapath', halls: ['Hall 1', 'Hall 2', 'Hall 3', 'Hall 4', 'Hall 5 (VIP)', 'Hall 6 (Atmos)'] },
    { name: 'Shimanto Shambhar, Dhanmondi 2', halls: ['Hall 1', 'Hall 2', 'Hall 3'] },
    { name: 'SKS Tower, Mohakhali', halls: ['Hall 1', 'Hall 2', 'Hall 3 (VIP)'] },
    { name: 'Sony Square, Mirpur', halls: ['Hall 1', 'Hall 2', 'Hall 3'] },
    { name: 'Bangladesh Military Museum, Bijoy Sarani', halls: ['Hall 1'] },
    { name: 'Centrepoint, Uttara', halls: ['Hall 1', 'Hall 2 (Royal)', 'Hall 3', 'Hall 4'] },
    { name: 'Bali Arcade, Chattogram', halls: ['Hall 1', 'Hall 2', 'Hall 3'] },
    { name: 'Finlay Square, Chattogram', halls: ['Hall 1', 'Hall 2'] },
    { name: 'Shimanto Tower, Narayanganj', halls: ['Hall 1', 'Hall 2', 'Hall 3'] },
];

const NOTIFICATION_APPS = [
    { id: 'telegram', label: 'Telegram' },
    { id: 'discord', label: 'Discord' },
    { id: 'whatsapp', label: 'WhatsApp' },
];

// --- TERMINAL UI HELPERS ---
const C = {
    reset: '\x1b[0m',
    bold: '\x1b[1m',
    dim: '\x1b[2m',
    green: '\x1b[32m',
    cyan: '\x1b[36m',
    yellow: '\x1b[33m',
    red: '\x1b[31m',
    magenta: '\x1b[35m',
};

function clearScreen() {
    process.stdout.write('\x1Bc');
}

function renderHeader(title, subtitle = '') {
    clearScreen();
    console.log(`${C.cyan}${C.bold}====================================================${C.reset}`);
    console.log(`${C.cyan}${C.bold}  🎬 STAR CINEPLEX 24/7 TICKET WATCHER${C.reset}`);
    console.log(`${C.cyan}${C.bold}====================================================${C.reset}`);
    console.log(`${C.bold}${title}${C.reset}`);
    if (subtitle) console.log(`${C.dim}${subtitle}${C.reset}`);
    console.log('');
}

function askQuestion(rl, promptText) {
    return new Promise((resolve) => rl.question(promptText, (ans) => resolve(ans.trim())));
}

function promptMultiSelect({ title, subtitle, items, initialSelected, allowManualAdd = false, allowBack = true }) {
    return new Promise((resolve) => {
        const selected = new Set(initialSelected || []);

        const draw = (errorMsg = '') => {
            renderHeader(title, subtitle);
            items.forEach((item, idx) => {
                const label = typeof item === 'string' ? item : item.label;
                const isChecked = selected.has(idx);
                const box = isChecked ? `${C.green}[✓]${C.reset}` : `${C.dim}[ ]${C.reset}`;
                const text = isChecked ? `${C.green}${C.bold}${label}${C.reset}` : label;
                console.log(`  ${C.yellow}${idx < 9 ? idx + 1 : `[${idx + 1}]`}.${C.reset} ${box} ${text}`);
            });

            console.log('');
            console.log(`${C.dim}----------------------------------------------------${C.reset}`);
            console.log(`  Press ${C.yellow}1-${Math.min(items.length, 9)}${C.reset} to toggle selection`);
            if (allowManualAdd) console.log(`  Press ${C.yellow}a${C.reset} to add a movie title manually`);
            const navControls = [
                `Press ${C.green}${C.bold}y${C.reset} to continue`,
                allowBack ? `${C.yellow}b${C.reset} to go back` : null,
                `${C.red}q${C.reset} to quit`,
            ].filter(Boolean);
            console.log(`  ${navControls.join('  |  ')}`);
            if (errorMsg) console.log(`\n  ${C.red}⚠ ${errorMsg}${C.reset}`);
        };

        readline.emitKeypressEvents(process.stdin);
        if (process.stdin.isTTY) process.stdin.setRawMode(true);
        process.stdin.resume();

        const cleanup = () => {
            process.stdin.removeListener('keypress', onKey);
            if (process.stdin.isTTY) process.stdin.setRawMode(false);
        };

        const onKey = (str, key) => {
            if ((key && key.ctrl && key.name === 'c') || str === 'q' || str === 'Q') {
                cleanup();
                process.exit(0);
            }

            if (allowBack && (str === 'b' || str === 'B' || (key && key.name === 'escape'))) {
                cleanup();
                resolve({ action: 'back', selected });
                return;
            }

            if (str >= '1' && str <= '9') {
                const index = parseInt(str, 10) - 1;
                if (index < items.length) {
                    if (selected.has(index)) selected.delete(index);
                    else selected.add(index);
                    draw();
                }
                return;
            }

            if (allowManualAdd && (str === 'a' || str === 'A')) {
                cleanup();
                const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
                rl.question(`\n  Enter movie title keyword (or 'b' to cancel): `, (customTitle) => {
                    rl.close();
                    const trimmed = customTitle.trim();
                    if (trimmed && trimmed.toLowerCase() !== 'b') {
                        items.push(trimmed);
                        selected.add(items.length - 1);
                    }
                    if (process.stdin.isTTY) process.stdin.setRawMode(true);
                    process.stdin.resume();
                    process.stdin.on('keypress', onKey);
                    draw();
                });
                return;
            }

            if (str === 'y' || str === 'Y') {
                if (selected.size === 0) {
                    draw('Select at least one option before pressing y.');
                    return;
                }
                cleanup();
                resolve({ action: 'next', selected });
            }
        };

        process.stdin.on('keypress', onKey);
        draw();
    });
}

function promptSingleChoice({
    title,
    subtitle,
    options,
    allowBack = true,
    allowMulti = false,
    enterChoice = null,
    enterHint = 'continue',
}) {
    return new Promise((resolve) => {
        renderHeader(title, subtitle);
        options.forEach((opt, idx) => {
            console.log(`  ${C.yellow}${idx + 1}.${C.reset} ${opt}`);
        });
        console.log('');
        console.log(`${C.dim}----------------------------------------------------${C.reset}`);
        const navControls = [
            `Press ${C.yellow}1-${options.length}${C.reset} to choose`,
            enterChoice !== null ? `${C.green}${C.bold}Enter${C.reset} to ${enterHint}` : null,
            allowMulti ? `${C.green}${C.bold}m${C.reset} to track multiple branches` : null,
            allowBack ? `${C.yellow}b${C.reset} to go back` : null,
            `${C.red}q${C.reset} to quit`,
        ].filter(Boolean);
        console.log(`  ${navControls.join('  |  ')}`);

        readline.emitKeypressEvents(process.stdin);
        if (process.stdin.isTTY) process.stdin.setRawMode(true);
        process.stdin.resume();

        const cleanup = () => {
            process.stdin.removeListener('keypress', onKey);
            if (process.stdin.isTTY) process.stdin.setRawMode(false);
        };

        const onKey = (str, key) => {
            if ((key && key.ctrl && key.name === 'c') || str === 'q' || str === 'Q') {
                cleanup();
                process.exit(0);
            }
            if (allowBack && (str === 'b' || str === 'B' || (key && key.name === 'escape'))) {
                cleanup();
                resolve('back');
                return;
            }
            if (allowMulti && (str === 'm' || str === 'M')) {
                cleanup();
                resolve('multi');
                return;
            }
            if (enterChoice !== null && (str === '\r' || str === '\n' || (key && (key.name === 'return' || key.name === 'enter')))) {
                cleanup();
                resolve(enterChoice);
                return;
            }
            const num = parseInt(str, 10);
            if (num >= 1 && num <= options.length) {
                cleanup();
                resolve(num);
            }
        };

        process.stdin.on('keypress', onKey);
    });
}

async function promptMultipleBranchTargets() {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

    try {
        renderHeader(
            'STEP 1 OF 6: TRACK MULTIPLE BRANCHES',
            'Each branch gets exactly one hall. Selection order is the fallback priority.'
        );

        let count;
        while (true) {
            const answer = await askQuestion(rl, `  How many branches do you want to track? (2-${BRANCHES.length}, b to cancel): `);
            if (answer.toLowerCase() === 'b') return null;
            const parsed = Number(answer);
            if (Number.isInteger(parsed) && parsed >= 2 && parsed <= BRANCHES.length) {
                count = parsed;
                break;
            }
            console.log(`  ${C.red}⚠ Enter a whole number from 2 to ${BRANCHES.length}.${C.reset}`);
        }

        const targets = [];
        for (let index = 0; index < count; index += 1) {
            renderHeader(
                `STEP 1 OF 6: BRANCH ${index + 1} OF ${count}`,
                'Choose one branch and one hall. Press b at a branch prompt to cancel.'
            );
            if (targets.length > 0) {
                console.log(`  ${C.dim}Selected so far: ${targets.map((target) => `${target.branch} (${target.hall})`).join(' → ')}${C.reset}\n`);
            }
            BRANCHES.forEach((branch, branchIndex) => {
                const alreadySelected = targets.some((target) => target.branch === branch.name);
                const suffix = alreadySelected ? `${C.dim} (already selected)${C.reset}` : '';
                console.log(`  ${C.yellow}${branchIndex + 1}.${C.reset} ${branch.name}${suffix}`);
            });
            console.log('');

            let branch = null;
            while (!branch) {
                const answer = await askQuestion(rl, `  Branch ${index + 1} number: `);
                if (answer.toLowerCase() === 'b') return null;
                const branchNumber = Number(answer);
                if (!Number.isInteger(branchNumber) || branchNumber < 1 || branchNumber > BRANCHES.length) {
                    console.log(`  ${C.red}⚠ Enter a branch number from 1 to ${BRANCHES.length}.${C.reset}`);
                    continue;
                }
                const candidate = BRANCHES[branchNumber - 1];
                if (targets.some((target) => target.branch === candidate.name)) {
                    console.log(`  ${C.red}⚠ ${candidate.name} is already selected. Each branch can appear only once.${C.reset}`);
                    continue;
                }
                branch = candidate;
            }

            console.log(`\n  ${C.cyan}${C.bold}${branch.name}${C.reset}`);
            branch.halls.forEach((hall, hallIndex) => {
                console.log(`  ${C.yellow}${hallIndex + 1}.${C.reset} ${hall}`);
            });
            console.log('');

            let hall = null;
            while (!hall) {
                const answer = await askQuestion(rl, `  Hall number (1-${branch.halls.length}, b to change branch): `);
                if (answer.toLowerCase() === 'b') break;
                const hallNumber = Number(answer);
                if (!Number.isInteger(hallNumber) || hallNumber < 1 || hallNumber > branch.halls.length) {
                    console.log(`  ${C.red}⚠ Enter a hall number from 1 to ${branch.halls.length}.${C.reset}`);
                    continue;
                }
                hall = branch.halls[hallNumber - 1];
            }

            if (!hall) {
                index -= 1;
                continue;
            }

            targets.push({ branch: branch.name, hall });
        }

        return targets;
    } finally {
        rl.close();
    }
}

function formatSavedAt(savedAt) {
    if (!savedAt) return 'unknown time';
    const date = new Date(savedAt);
    return Number.isNaN(date.getTime()) ? savedAt : date.toLocaleString();
}

function resolveSavedSetup(settings) {
    const branchTargets = settings.branches.map((entry) => {
        const branch = BRANCHES.find((candidate) => candidate.name === entry.branch);
        if (!branch) {
            throw new Error(`Saved branch "${entry.branch}" is not in the current branch list.`);
        }
        if (!branch.halls.includes(entry.hall)) {
            throw new Error(`Saved hall "${entry.hall}" is not available at ${entry.branch}.`);
        }
        return { branch: branch.name, hall: entry.hall };
    });

    const selectedApps = settings.alerts.map((id) => NOTIFICATION_APPS.find((app) => app.id === id));
    if (selectedApps.some((app) => !app)) {
        throw new Error('Saved setup includes an unsupported notification app.');
    }

    return {
        branchTargets,
        selectedMovies: settings.movies,
        selectedApps,
        intervalMinutes: settings.intervalMinutes,
    };
}

function promptResumeSaved(settings, setup) {
    const branchSummary = setup.branchTargets
        .map((target, index) => `${index + 1}. ${target.branch} (${target.hall})`)
        .join(' → ');
    const alertSummary = setup.selectedApps.map((app) => app.label).join(', ');

    return promptSingleChoice({
        title: 'RESUME SAVED SETUP',
        subtitle: [
            `Saved ${formatSavedAt(settings.savedAt)}`,
            `Branches: ${branchSummary}`,
            `Movies: ${setup.selectedMovies.join(', ')}`,
            `Alerts: ${alertSummary}`,
            `Interval: ${setup.intervalMinutes} min`,
        ].join('\n  '),
        options: [
            'Resume saved setup and start scanning',
            'Start a new setup',
        ],
        allowBack: false,
        enterChoice: 1,
        enterHint: 'resume',
    });
}

function promptStartupNotice(message) {
    return new Promise((resolve) => {
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
        renderHeader('SAVED SETUP NOT AVAILABLE', message);
        rl.question('  Press Enter to start a new setup...', () => {
            rl.close();
            resolve();
        });
    });
}

function hasConfiguredKeys(appId) {
    if (appId === 'telegram') return Boolean(CREDS.telegramBotToken && CREDS.telegramChatId);
    if (appId === 'discord') return Boolean(CREDS.discordWebhook);
    if (appId === 'whatsapp') return Boolean(CREDS.whatsappAccessToken && CREDS.whatsappPhoneNumberId && (CREDS.whatsappToNumber || CREDS.whatsappToNumber2 || CREDS.whatsappToNumber3));
    return false;
}

async function promptNotificationSetup(selectedApps) {
    const statusSummary = selectedApps
        .map((app) => `${app.label}: ${hasConfiguredKeys(app.id) ? 'Keys found' : 'Not configured'}`)
        .join(' | ');

    const choice = await promptSingleChoice({
        title: 'STEP 4 OF 6: NOTIFICATION CREDENTIALS',
        subtitle: statusSummary,
        options: [
            'API key / setup is already done (use existing .env / GitHub Secrets)',
            'Set up / enter API keys now through the terminal',
        ],
        allowBack: true,
    });

    if (choice === 'back') return 'back';

    if (choice === 1) {
        const missing = selectedApps.filter((app) => !hasConfiguredKeys(app.id));
        if (missing.length === 0) return 'next';

        renderHeader(
            'STEP 4 OF 6: MISSING CREDENTIALS DETECTED',
            `Keys missing for: ${missing.map((m) => m.label).join(', ')} (Type 'b' to go back)`
        );
    } else {
        renderHeader(
            'STEP 4 OF 6: ENTER NOTIFICATION CREDENTIALS',
            `Saved automatically to .env for local runs. (Type 'b' on any field to go back)`
        );
    }

    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

    for (const app of selectedApps) {
        if (choice === 1 && hasConfiguredKeys(app.id)) continue;

        if (app.id === 'telegram') {
            console.log(`\n  ${C.cyan}${C.bold}[Telegram Bot]${C.reset}`);
            const token = await askQuestion(
                rl,
                `  Bot Token (from @BotFather)${CREDS.telegramBotToken ? ` [${CREDS.telegramBotToken.slice(0, 10)}...]` : ''}: `
            );
            if (token.toLowerCase() === 'b') {
                rl.close();
                return 'back';
            }

            const chatId = await askQuestion(
                rl,
                `  Chat ID (from @userinfobot)${CREDS.telegramChatId ? ` [${CREDS.telegramChatId}]` : ''}: `
            );
            if (chatId.toLowerCase() === 'b') {
                rl.close();
                return 'back';
            }

            if (token) CREDS.telegramBotToken = token;
            if (chatId) CREDS.telegramChatId = chatId;
        }

        if (app.id === 'discord') {
            console.log(`\n  ${C.cyan}${C.bold}[Discord Webhook]${C.reset}`);
            const webhook = await askQuestion(
                rl,
                `  Webhook URL${CREDS.discordWebhook ? ` [${CREDS.discordWebhook.slice(0, 28)}...]` : ''}: `
            );
            if (webhook.toLowerCase() === 'b') {
                rl.close();
                return 'back';
            }
            if (webhook) CREDS.discordWebhook = webhook;
        }

        if (app.id === 'whatsapp') {
            console.log(`\n  ${C.cyan}${C.bold}[WhatsApp (Meta API)]${C.reset}`);
            console.log(`  ${C.dim}Recipient numbers are read from WA_TO_NUMBER, WA_TO_NUMBER_2, and WA_TO_NUMBER_3 in .env.${C.reset}`);
            const accessToken = await askQuestion(
                rl,
                `  Access Token${CREDS.whatsappAccessToken ? ` [${CREDS.whatsappAccessToken.slice(0, 10)}...]` : ''}: `
            );
            if (accessToken.toLowerCase() === 'b') {
                rl.close();
                return 'back';
            }

            const phoneNumberId = await askQuestion(
                rl,
                `  Phone Number ID${CREDS.whatsappPhoneNumberId ? ` [${CREDS.whatsappPhoneNumberId}]` : ''}: `
            );
            if (phoneNumberId.toLowerCase() === 'b') {
                rl.close();
                return 'back';
            }

            if (accessToken) CREDS.whatsappAccessToken = accessToken;
            if (phoneNumberId) CREDS.whatsappPhoneNumberId = phoneNumberId;
        }
    }

    rl.close();
    saveEnvFile(CREDS);
    console.log(`\n  ${C.green}✓ Credentials saved to .env${C.reset}`);
    await new Promise((r) => setTimeout(r, 800));
    return 'next';
}

function promptInterval(initialInterval = '') {
    return new Promise((resolve) => {
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

        const ask = (errorMsg = '') => {
            renderHeader(
                'STEP 5 OF 6: CHECK INTERVAL',
                'Set scan frequency (0.15, 0.5, or 1 to 30 mins). Type \'b\' to go back.'
            );
            if (errorMsg) console.log(`  ${C.red}⚠ ${errorMsg}${C.reset}\n`);

            const defaultHint = initialInterval ? ` [${initialInterval}]` : '';
            rl.question(`  Enter minutes (${C.yellow}0.15 / 0.5 / 1 - 30${C.reset})${defaultHint}: `, (answer) => {
                const raw = answer.trim();
                if (raw.toLowerCase() === 'b') {
                    rl.close();
                    resolve({ action: 'back' });
                    return;
                }
                const interval = parseScanInterval(raw === '' && initialInterval ? String(initialInterval) : raw);
                if (interval === null) {
                    ask('Enter 0.15, 0.5, or a whole number from 1 to 30 (or b to go back).');
                } else {
                    rl.close();
                    resolve({ action: 'next', value: interval });
                }
            });
        };

        ask();
    });
}

async function fetchComingSoonMovies() {
    renderHeader(
        'STEP 2 OF 6: FETCHING COMING SOON MOVIES',
        `Loading ${CONFIG.comingSoonUrl} ...`
    );
    console.log(`  ${C.dim}Launching headless browser, please wait...${C.reset}`);

    let browser;
    try {
        browser = await chromium.launch({ headless: true });
        const page = await browser.newPage();
        await page.goto(CONFIG.comingSoonUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
        return (await fetchComingSoonTitles(page)).slice(0, 9);
    } catch (err) {
        throw new Error(`Could not load Coming Soon movies: ${err.message}`, { cause: err });
    } finally {
        if (browser) await browser.close();
    }
}

function maskPhoneNumber(number) {
    return number.length > 6 ? `${number.slice(0, 3)}***${number.slice(-3)}` : '***';
}

function formatElapsed(ms) {
    const totalSeconds = Math.max(0, Math.floor(ms / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    return [hours, minutes, seconds].map((part) => String(part).padStart(2, '0')).join(':');
}

function findExecutable(command) {
    const directories = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
    for (const directory of directories) {
        const candidate = path.join(directory, command);
        try {
            fs.accessSync(candidate, fs.constants.X_OK);
            return candidate;
        } catch {
            // Keep searching PATH.
        }
    }
    return null;
}

function playMatchSound() {
    if (!fs.existsSync(MATCH_SOUND_PATH)) {
        return `Match sound file not found at ${MATCH_SOUND_PATH}`;
    }

    try {
        if (process.platform === 'win32') {
            const player = spawn('powershell.exe', [
                '-NoProfile',
                '-NonInteractive',
                '-ExecutionPolicy',
                'Bypass',
                '-WindowStyle',
                'Hidden',
                '-File',
                MATCH_SOUND_SCRIPT_PATH,
                MATCH_SOUND_PATH,
            ], {
                stdio: 'ignore',
                windowsHide: true,
            });
            player.on('error', () => { });
            player.unref();
            return null;
        }

        if (process.platform === 'darwin') {
            const afplay = findExecutable('afplay');
            if (!afplay) return 'No audio player found on macOS (afplay is required).';
            const player = spawn(afplay, [MATCH_SOUND_PATH], { detached: true, stdio: 'ignore' });
            player.on('error', () => { });
            player.unref();
            return null;
        }

        if (process.platform === 'linux') {
            const players = [
                { command: 'ffplay', args: ['-nodisp', '-autoexit', '-loglevel', 'quiet', MATCH_SOUND_PATH] },
                { command: 'mpv', args: ['--no-video', '--really-quiet', MATCH_SOUND_PATH] },
                { command: 'cvlc', args: ['--play-and-exit', '--intf', 'dummy', MATCH_SOUND_PATH] },
                { command: 'vlc', args: ['--play-and-exit', '--intf', 'dummy', MATCH_SOUND_PATH] },
            ];
            for (const candidate of players) {
                const executable = findExecutable(candidate.command);
                if (!executable) continue;
                const player = spawn(executable, candidate.args, { detached: true, stdio: 'ignore' });
                player.on('error', () => { });
                player.unref();
                return null;
            }
            return 'No supported audio player found on Linux (install ffplay, mpv, or VLC).';
        }

        return `Match alarm sound is not supported on ${process.platform}.`;
    } catch (error) {
        return `Could not play match sound: ${error.message}`;
    }
}

async function sendNotifications(message, selectedAppIds, movieName = message) {
    process.stdout.write('\x07');

    if (selectedAppIds.has('telegram') && CREDS.telegramBotToken && CREDS.telegramChatId) {
        await fetch(`https://api.telegram.org/bot${CREDS.telegramBotToken}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: CREDS.telegramChatId, text: message }),
        }).catch(() => { });
    }

    if (selectedAppIds.has('discord') && CREDS.discordWebhook) {
        await fetch(CREDS.discordWebhook, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ content: message }),
        }).catch(() => { });
    }

    const whatsappRecipients = [...new Set([
        CREDS.whatsappToNumber,
        CREDS.whatsappToNumber2,
        CREDS.whatsappToNumber3,
    ].filter(Boolean))];

    if (selectedAppIds.has('whatsapp') && CREDS.whatsappAccessToken && CREDS.whatsappPhoneNumberId && whatsappRecipients.length > 0) {
        await Promise.allSettled(whatsappRecipients.map(async (recipient) => {
            try {
                const response = await fetch(`https://graph.facebook.com/v26.0/${CREDS.whatsappPhoneNumberId}/messages`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${CREDS.whatsappAccessToken}`,
                    },
                    body: JSON.stringify({
                        messaging_product: 'whatsapp',
                        to: recipient,
                        type: 'template',
                        template: {
                            name: 'movie_ticket_available',
                            language: { code: 'en' },
                            components: [
                                {
                                    type: 'body',
                                    parameters: [
                                        { type: 'text', text: movieName }
                                    ]
                                }
                            ]
                        }
                    }),
                });
                const data = await response.json();
                if (!response.ok) {
                    console.error(`WhatsApp API error for ${maskPhoneNumber(recipient)} (${response.status}):`, JSON.stringify(data, null, 2));
                } else {
                    const messageId = data.messages?.[0]?.id;
                    console.log(`WhatsApp sent to ${maskPhoneNumber(recipient)}: ${messageId}`);
                }
            } catch (error) {
                console.error(`WhatsApp send to ${maskPhoneNumber(recipient)} failed:`, error.message);
            }
        }));
    }
}

async function startMonitor(branchTargets, selectedMovies, selectedApps, intervalMinutes, startupNotices = []) {
    const primaryBranch = branchTargets[0];
    const selectedAppIds = new Set(selectedApps.map((a) => a.id));
    const logs = [];
    let isChecking = false;
    let stopped = false;
    let handoffStatus = 'Chrome handoff pending.';
    let scanTimer;
    let dashboardTimer;
    let dashboardUrl = '';
    let keypressHandler;
    let nextRunAt = Date.now();
    let nextIntervalMinutes = intervalMinutes;
    const sessionStartedAt = Date.now();
    let sessionEndedAt = null;

    const addLog = (msg) => {
        const time = new Date().toLocaleTimeString();
        logs.unshift(`[${time}] ${msg}`);
        if (logs.length > 10) logs.pop();
    };

    if (SHOWTIME_WINDOW.error) {
        addLog(`${C.yellow}Showtime window fallback (${SHOWTIME_WINDOW.label}): ${SHOWTIME_WINDOW.error}${C.reset}`);
    }
    if (SHOWTIME_START.error) {
        addLog(`${C.yellow}Showtime start date ignored: ${SHOWTIME_START.error}${C.reset}`);
    } else if (SHOWTIME_START.date) {
        addLog(`Scanning showtime dates from ${SHOWTIME_START.label}.`);
    }
    if (branchTargets.length > 1) {
        addLog(`Branch priority: ${branchTargets.map((target) => `${target.branch} (${target.hall})`).join(' → ')}`);
    }

    for (const notice of startupNotices) {
        addLog(notice);
    }

    const missingCredentialApps = selectedApps.filter((app) => !hasConfiguredKeys(app.id));
    if (missingCredentialApps.length > 0) {
        addLog(`${C.yellow}Missing credentials for ${missingCredentialApps.map((app) => app.label).join(', ')}; alerts may fail.${C.reset}`);
    }

    if (BURST.error) {
        addLog(`${C.yellow}Burst mode disabled: ${BURST.error}${C.reset}`);
    } else if (BURST.enabled) {
        addLog(`${C.magenta}Burst mode: ${BURST.intervalMinutes} min scans from ${formatClock(BURST.startMinutes)} to ${formatClock(BURST.endMinutes)}.${C.reset}`);
    }

    const drawDashboard = () => {
        const burstActiveNow = isBurstActive(BURST);
        renderHeader(
            stopped ? 'TICKET MATCH FOUND — MONITOR STOPPED' : '24/7 LIVE MONITOR ACTIVE (LOCAL)',
            stopped ? handoffStatus : 'Controls: [r] Check Now  |  [q] Quit'
        );
        console.log(`  ${C.bold}Branch   :${C.reset} ${C.cyan}${primaryBranch.branch}${C.reset}`);
        console.log(`  ${C.bold}Hall     :${C.reset} ${C.cyan}${primaryBranch.hall}${C.reset}`);
        if (branchTargets.length > 1) {
            console.log(`  ${C.bold}Priority :${C.reset} ${C.cyan}${branchTargets.map((target, index) => `${index + 1}. ${target.branch} (${target.hall})`).join(' → ')}${C.reset}`);
        }
        console.log(`  ${C.bold}Movies   :${C.reset} ${C.green}${selectedMovies.join(', ')}${C.reset}`);
        if (SHOWTIME_START.date) {
            console.log(`  ${C.bold}Dates    :${C.reset} ${C.cyan}From ${SHOWTIME_START.label}${C.reset}`);
        }
        console.log(`  ${C.bold}Alerts   :${C.reset} ${C.yellow}${selectedApps.map((app) => app.label).join(', ')}${C.reset}`);
        const burstLabel = BURST.enabled
            ? ` ${C.dim}(burst ${BURST.intervalMinutes} min, ${formatClock(BURST.startMinutes)}–${formatClock(BURST.endMinutes)})${C.reset}`
            : '';
        console.log(`  ${C.bold}Interval :${C.reset} Every ${C.yellow}${intervalMinutes} min${C.reset}${burstLabel}`);
        console.log(`  ${C.bold}Web UI   :${C.cyan}${dashboardUrl || 'Starting local dashboard...'}${C.reset}`);

        const secsLeft = Math.max(0, Math.ceil((nextRunAt - Date.now()) / 1000));
        const statusText = stopped
            ? `${C.green}Stopped after first new showtime match${C.reset}`
            : isChecking
                ? `${C.yellow}Scanning Star Cineplex now...${C.reset}`
                : `Next scan in ${C.bold}${Math.floor(secsLeft / 60)}m ${secsLeft % 60}s${C.reset}`;
        console.log(`  ${C.bold}Status   :${C.reset} ${statusText}${burstActiveNow ? ` ${C.magenta}[burst window]${C.reset}` : ''}`);
        console.log(`  ${C.bold}Session  :${C.reset} ${C.green}${formatElapsed((sessionEndedAt ?? Date.now()) - sessionStartedAt)}${C.reset}`);
        console.log(`\n${C.dim}--- Activity Log -----------------------------------${C.reset}`);
        logs.forEach((log) => console.log(`  ${log}`));
    };

    const stopMonitor = () => {
        stopped = true;
        if (!sessionEndedAt) sessionEndedAt = Date.now();
        if (scanTimer) clearTimeout(scanTimer);
        if (dashboardTimer) clearInterval(dashboardTimer);
        if (keypressHandler) process.stdin.removeListener('keypress', keypressHandler);
        if (process.stdin.isTTY) process.stdin.setRawMode(false);
        process.stdin.pause();
    };

    const runCheck = async () => {
        if (stopped || isChecking) return;
        isChecking = true;
        addLog('Starting showtime scan...');
        drawDashboard();

        let browser;
        let context;
        try {
            browser = await chromium.launch({ headless: true });
            context = await browser.newContext();
            const page = await context.newPage();
            await page.goto(CONFIG.nowShowingUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
            const nowShowingMovies = await fetchNowShowingMovieLinks(page);
            const currentlyShowingMovies = nowShowingMovies.filter((movie) =>
                selectedMovies.some((selectedMovie) => movieMatches(movie.title, selectedMovie))
            );

            if (currentlyShowingMovies.length === 0) {
                addLog('None of the selected movies are currently on the Now Showing list.');
                return;
            }

            await page.goto(CONFIG.showtimesUrl, { waitUntil: 'networkidle', timeout: 45000 });
            await page.waitForSelector('#main-content button[aria-pressed]', { timeout: 20000 });

            const movieTitles = currentlyShowingMovies.map((movie) => movie.title);
            const attempts = [];
            for (const target of branchTargets) {
                try {
                    const results = await findNextAvailableShowtimes(
                        page,
                        [target.branch],
                        movieTitles,
                        target.hall,
                        SHOWTIME_WINDOW,
                        SHOWTIME_START.date
                    );
                    if (results[0]) attempts.push({ ...results[0], hall: target.hall });
                } catch (error) {
                    addLog(`${C.yellow}Branch scan failed for ${target.branch}: ${error.message}${C.reset}`);
                }
            }

            const showtime = attempts[0];
            if (showtime) {
                const bookingUrl = validateStarCineplexBookingUrl(showtime.url);
                const alertMsg =
                    `🎬 TICKETS LIVE!\n` +
                    `Movie: ${showtime.movie}\n` +
                    `Branch: ${showtime.branch}\n` +
                    `Hall: ${showtime.hall}\n` +
                    `Date: ${showtime.date}\n` +
                    `Showtime: ${showtime.time}\n` +
                    `Book: ${bookingUrl}`;

                addLog(`${C.green}MATCH FOUND: ${showtime.movie} @ ${showtime.branch}, ${showtime.hall} — ${showtime.date}, ${showtime.time}.${C.reset}`);
                if (MATCH_SOUND_PATH) {
                    const soundError = playMatchSound();
                    if (soundError) {
                        addLog(`${C.yellow}${soundError}${C.reset}`);
                    } else {
                        addLog('Playing match alarm sound...');
                    }
                }
                stopMonitor();

                // Alert in the background so Chrome opens immediately instead of waiting
                // for Telegram/Discord/WhatsApp round-trips.
                void sendNotifications(alertMsg, selectedAppIds, showtime.movie).catch((error) => {
                    addLog(`${C.red}Notification error: ${error.message}${C.reset}`);
                });

                addLog('Opening the official booking page in Chrome...');
                handoffStatus = 'Opening Chrome for booking...';
                drawDashboard();

                let bookedAttempt = null;
                let lastBookingError = null;
                for (let index = 0; index < attempts.length; index += 1) {
                    const attempt = attempts[index];
                    handoffStatus = `Trying ${attempt.branch} (${attempt.hall})...`;
                    addLog(`Trying seats at ${attempt.branch}, ${attempt.hall}...`);
                    drawDashboard();

                    try {
                        const attemptUrl = validateStarCineplexBookingUrl(attempt.url);
                        await autoBookTickets(attemptUrl, {
                            title: attempt.movie,
                            branch: attempt.branch,
                            hall: attempt.hall,
                            date: attempt.date,
                            time: attempt.time
                        });
                        bookedAttempt = attempt;
                        handoffStatus = 'Seats auto-selected! Complete payment in browser. !! ';
                        addLog(`Auto-booking completed at ${attempt.branch} (${attempt.hall}) - seats selected. Complete payment manually. !!`);

                        if (index > 0) {
                            const fallbackMsg =
                                `🎬 SEATS SECURED (FALLBACK)\n` +
                                `Movie: ${attempt.movie}\n` +
                                `Branch: ${attempt.branch}\n` +
                                `Hall: ${attempt.hall}\n` +
                                `Date: ${attempt.date}\n` +
                                `Showtime: ${attempt.time}\n` +
                                `Book: ${attemptUrl}`;
                            void sendNotifications(fallbackMsg, selectedAppIds, attempt.movie).catch((error) => {
                                addLog(`${C.red}Notification error: ${error.message}${C.reset}`);
                            });
                        }
                        break;
                    } catch (autoBookError) {
                        lastBookingError = autoBookError;
                        addLog(`${C.yellow}No seats at ${attempt.branch} (${attempt.hall}): ${autoBookError.message}${C.reset}`);
                        if (index < attempts.length - 1) {
                            addLog('Trying the next branch in priority...');
                        }
                    }
                }

                if (!bookedAttempt) {
                    handoffStatus = `Seat auto-selection failed at all branches: ${lastBookingError ? lastBookingError.message : 'unknown error'}. Continue in the open Chrome window.`;
                    addLog(`${C.yellow}Seat auto-selection failed at all configured branches; continue in the open Chrome window.${C.reset}`);
                }
            } else {
                addLog('Scan finished. No new releases found.');
            }
        } catch (err) {
            addLog(`${C.red}Scan error: ${err.message}${C.reset}`);
            if (stopped) {
                handoffStatus = `Chrome could not be opened: ${err.message}`;
                console.error(`Handoff error: ${err.message}`);
            }
        } finally {
            if (context) await context.close();
            if (browser) await browser.close();
            isChecking = false;
            drawDashboard();
        }
    };

    const scheduleNextScan = () => {
        if (stopped) return;
        const { delayMs } = getScheduleDelay(BURST, intervalMinutes);
        nextIntervalMinutes = delayMs / 60_000;
        nextRunAt = Date.now() + delayMs;
        scanTimer = setTimeout(runScheduledCheck, delayMs);
    };

    const runScheduledCheck = async () => {
        try {
            await runCheck();
        } catch (error) {
            addLog(`${C.red}Scheduler error: ${error.message}${C.reset}`);
        } finally {
            if (!stopped) scheduleNextScan();
        }
    };

    const requestImmediateCheck = () => {
        if (stopped || isChecking) return false;
        if (scanTimer) {
            clearTimeout(scanTimer);
            scanTimer = undefined;
        }
        nextRunAt = Date.now();
        void runScheduledCheck();
        return true;
    };

    const dashboardHtml = fs.readFileSync(new URL('./dashboard.html', import.meta.url));
    let dashboardBackground = null;
    try {
        dashboardBackground = fs.readFileSync(new URL('./assets/dashboard-background.png', import.meta.url));
    } catch {
        console.warn('Dashboard background image not found; falling back to plain background.');
    }
    let dashboardFavicon = null;
    try {
        dashboardFavicon = fs.readFileSync(new URL('./assets/favicon.ico', import.meta.url));
    } catch {
        console.warn('Dashboard favicon not found; dashboard will load without a favicon.');
    }
    const dashboardServer = createServer((request, response) => {
        const host = request.headers.host || '';
        const isLoopbackHost = [
            `localhost:${DASHBOARD_PORT}`,
            `127.0.0.1:${DASHBOARD_PORT}`,
            `[::1]:${DASHBOARD_PORT}`
        ].includes(host.toLowerCase());
        const isLoopbackClient = request.socket.remoteAddress === '127.0.0.1' ||
            request.socket.remoteAddress === '::ffff:127.0.0.1' ||
            request.socket.remoteAddress === '::1';

        if (!isLoopbackHost || !isLoopbackClient) {
            response.writeHead(403);
            response.end('Forbidden');
            return;
        }

        if (request.method === 'GET' && request.url === '/') {
            response.writeHead(200, {
                'Content-Type': 'text/html; charset=utf-8',
                'Cache-Control': 'no-store',
                'X-Content-Type-Options': 'nosniff',
                'Content-Security-Policy': "default-src 'self'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'unsafe-inline'; connect-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com; img-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
            });
            response.end(dashboardHtml);
            return;
        }

        if (request.method === 'GET' && request.url === '/assets/dashboard-background.png') {
            if (!dashboardBackground) {
                response.writeHead(404, {
                    'Cache-Control': 'no-store',
                    'X-Content-Type-Options': 'nosniff'
                });
                response.end('Not found');
                return;
            }
            response.writeHead(200, {
                'Content-Type': 'image/png',
                'Cache-Control': 'public, max-age=86400',
                'X-Content-Type-Options': 'nosniff'
            });
            response.end(dashboardBackground);
            return;
        }

        if (request.method === 'GET' && (request.url === '/assets/favicon.ico' || request.url === '/favicon.ico')) {
            if (!dashboardFavicon) {
                response.writeHead(404, {
                    'Cache-Control': 'no-store',
                    'X-Content-Type-Options': 'nosniff'
                });
                response.end('Not found');
                return;
            }
            response.writeHead(200, {
                'Content-Type': 'image/x-icon',
                'Cache-Control': 'public, max-age=86400',
                'X-Content-Type-Options': 'nosniff'
            });
            response.end(dashboardFavicon);
            return;
        }

        if (request.method === 'GET' && request.url === '/api/state') {
            const state = {
                branch: branchTargets.map((target) => target.branch).join(' → '),
                hall: [...new Set(branchTargets.map((target) => target.hall))].join(' → '),
                movies: selectedMovies,
                alerts: selectedApps.map((app) => app.label),
                intervalMinutes,
                nextIntervalMinutes,
                burstMode: isBurstActive(BURST),
                burstWindow: BURST.enabled
                    ? `${formatClock(BURST.startMinutes)}–${formatClock(BURST.endMinutes)} @ ${BURST.intervalMinutes} min`
                    : null,
                showtimeWindow: SHOWTIME_WINDOW.label,
                showtimeTarget: SHOWTIME_WINDOW.targetLabel,
                showtimeStartDate: SHOWTIME_START.date ? SHOWTIME_START.label : null,
                status: stopped ? 'stopped' : isChecking ? 'scanning' : 'watching',
                nextRunAt,
                sessionStartedAt,
                sessionEndedAt,
                logs: logs.map((entry) => entry.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, ''))
            };
            response.writeHead(200, {
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': 'no-store',
                'X-Content-Type-Options': 'nosniff'
            });
            response.end(JSON.stringify(state));
            return;
        }

        if (request.method === 'POST' && request.url === '/api/check') {
            if (request.headers.origin !== `http://${host}`) {
                response.writeHead(403);
                response.end('Forbidden');
                return;
            }
            if (stopped || isChecking) {
                response.writeHead(409, { 'Content-Type': 'application/json' });
                response.end(JSON.stringify({ error: stopped ? 'Monitor has stopped.' : 'A scan is already running.' }));
                return;
            }
            response.writeHead(202, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ accepted: true }));
            requestImmediateCheck();
            return;
        }

        response.writeHead(404);
        response.end('Not found');
    });

    await new Promise((resolve, reject) => {
        const onError = (error) => reject(new Error(
            `Could not start the local dashboard at http://localhost:${DASHBOARD_PORT}: ${error.message}`,
            { cause: error }
        ));
        dashboardServer.once('error', onError);
        dashboardServer.listen(DASHBOARD_PORT, 'localhost', () => {
            dashboardServer.removeListener('error', onError);
            resolve();
        });
    });
    dashboardUrl = `http://localhost:${DASHBOARD_PORT}/`;
    console.log(`Local dashboard: ${dashboardUrl}`);

    readline.emitKeypressEvents(process.stdin);
    if (process.stdin.isTTY) process.stdin.setRawMode(true);
    process.stdin.resume();
    keypressHandler = (str, key) => {
        if (stopped) return;
        if ((key && key.ctrl && key.name === 'c') || str === 'q' || str === 'Q') {
            if (process.stdin.isTTY) process.stdin.setRawMode(false);
            process.exit(0);
        }
        if (str === 'r' || str === 'R') requestImmediateCheck();
    };
    process.stdin.on('keypress', keypressHandler);

    await runCheck();
    if (!stopped) {
        scheduleNextScan();
        dashboardTimer = setInterval(drawDashboard, 1000);
    }
}

async function promptBrowserHandoff() {
    return new Promise((resolve) => {
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
        renderHeader(
            'STEP 6 OF 6: SAFE CHROME HANDOFF',
            'On the first new showtime match, monitoring stops and Chrome opens the official booking link.'
        );
        console.log(`  ${C.dim}Cloudflare verification, sign-in, seat selection and payment stay manual.${C.reset}\n`);
        rl.question('  Press Enter to continue, or b to go back: ', (answer) => {
            rl.close();
            resolve(answer.trim().toLowerCase() === 'b' ? 'back' : null);
        });
    });
}

// --- MAIN WIZARD STATE MACHINE ---
async function main() {
    let savedSettings = null;
    let savedSettingsError = null;

    if (!FORCE_NEW) {
        try {
            savedSettings = loadTrackerSettings();
        } catch (error) {
            savedSettingsError = error.message;
        }
    }

    let savedSetup = null;
    if (savedSettings) {
        try {
            savedSetup = resolveSavedSetup(savedSettings);
        } catch (error) {
            savedSettingsError = error.message;
        }
    }

    if (savedSetup) {
        const resumeNotices = [
            `Resumed saved setup from ${formatSavedAt(savedSettings.savedAt)}.`,
            'Run "npm run resume" to skip this prompt next time.',
        ];

        if (FORCE_RESUME) {
            await startMonitor(
                savedSetup.branchTargets,
                savedSetup.selectedMovies,
                savedSetup.selectedApps,
                savedSetup.intervalMinutes,
                resumeNotices
            );
            return;
        }

        const resumeChoice = await promptResumeSaved(savedSettings, savedSetup);
        if (resumeChoice === 1) {
            await startMonitor(
                savedSetup.branchTargets,
                savedSetup.selectedMovies,
                savedSetup.selectedApps,
                savedSetup.intervalMinutes,
                resumeNotices
            );
            return;
        }
    } else if (savedSettingsError) {
        await promptStartupNotice(savedSettingsError);
    } else if (FORCE_RESUME) {
        await promptStartupNotice(`No saved setup was found at ${SETTINGS_PATH}. Starting the setup wizard.`);
    }

    let step = 1;
    let branchTargets = null;
    let comingSoonMovies = null;
    let movieIndices = new Set();
    let appIndices = new Set();
    let intervalMinutes = '';

    while (step <= 6) {
        if (step === 1) {
            const branchChoice = await promptSingleChoice({
                title: 'STEP 1 OF 6: SELECT BRANCH AND HALL',
                subtitle: 'Choose one branch, or press m to track multiple branches (one hall each).',
                options: BRANCHES.map(({ name }) => name),
                allowBack: false,
                allowMulti: true,
            });

            if (branchChoice === 'multi') {
                const multipleTargets = await promptMultipleBranchTargets();
                if (!multipleTargets) continue;
                branchTargets = multipleTargets;
                step = 2;
                continue;
            }

            const branch = BRANCHES[branchChoice - 1];
            const hallChoice = await promptSingleChoice({
                title: 'STEP 1 OF 6: SELECT BRANCH AND HALL',
                subtitle: `Choose one hall at ${branch.name}.`,
                options: branch.halls,
                allowBack: true,
            });
            if (hallChoice === 'back') continue;
            branchTargets = [{ branch: branch.name, hall: branch.halls[hallChoice - 1] }];
            step = 2;
        } else if (step === 2) {
            if (!comingSoonMovies) {
                comingSoonMovies = await fetchComingSoonMovies();
            }
            const res = await promptMultiSelect({
                title: 'STEP 2 OF 6: SELECT COMING SOON MOVIES',
                subtitle: 'Fetched live from Coming Soon. Toggle with numbers, then press y.',
                items: comingSoonMovies,
                initialSelected: movieIndices,
                allowManualAdd: true,
                allowBack: true,
            });
            movieIndices = res.selected;
            step = res.action === 'back' ? 1 : 3;
        } else if (step === 3) {
            const res = await promptMultiSelect({
                title: 'STEP 3 OF 6: SELECT NOTIFICATION APP(S)',
                subtitle: 'Toggle one or more apps (1-2), then press y.',
                items: NOTIFICATION_APPS,
                initialSelected: appIndices,
                allowBack: true,
            });
            appIndices = res.selected;
            step = res.action === 'back' ? 2 : 4;
        } else if (step === 4) {
            const selectedApps = [...appIndices].map((i) => NOTIFICATION_APPS[i]);
            const action = await promptNotificationSetup(selectedApps);
            step = action === 'back' ? 3 : 5;
        } else if (step === 5) {
            const res = await promptInterval(intervalMinutes);
            if (res.action === 'back') {
                step = 4;
            } else {
                intervalMinutes = res.value;
                step = 6;
            }
        } else if (step === 6) {
            const action = await promptBrowserHandoff();
            if (action === 'back') {
                step = 5;
            } else {
                step = 7;
            }
        }
    }

    const selectedMovies = [...movieIndices].map((i) => comingSoonMovies[i]);
    const selectedApps = [...appIndices].map((i) => NOTIFICATION_APPS[i]);
    const startupNotices = [];

    try {
        saveTrackerSettings({
            branches: branchTargets,
            movies: selectedMovies,
            alerts: selectedApps.map((app) => app.id),
            intervalMinutes,
        });
        startupNotices.push('Setup saved to tracker.config.json. Run "npm run resume" to skip the wizard next time.');
    } catch (error) {
        startupNotices.push(`${C.yellow}Could not save setup: ${error.message}${C.reset}`);
    }

    await startMonitor(branchTargets, selectedMovies, selectedApps, intervalMinutes, startupNotices);
}

main().catch((error) => {
    console.error(`Startup error: ${error.message}`);
    process.exitCode = 1;
});