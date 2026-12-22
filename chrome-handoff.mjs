import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export function validateStarCineplexBookingUrl(value) {
    let url;
    try {
        url = new URL(value);
    } catch (error) {
        throw new Error('The booking link is not a valid URL.', { cause: error });
    }

    if (url.protocol !== 'https:' || url.hostname !== 'starcineplex.com' || url.port || url.username || url.password) {
        throw new Error('Refusing to open a booking link outside https://starcineplex.com.');
    }

    return url.href;
}

function getChromeCommand(url) {
    if (process.platform === 'win32') {
        const installedPaths = [
            process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, 'Google', 'Chrome', 'Application', 'chrome.exe'),
            process.env['PROGRAMFILES(X86)'] && path.join(process.env['PROGRAMFILES(X86)'], 'Google', 'Chrome', 'Application', 'chrome.exe'),
            process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe')
        ].filter(Boolean);
        return {
            command: installedPaths.find((candidate) => fs.existsSync(candidate)) || 'chrome.exe',
            args: ['--profile-directory=Default', url]
        };
    }

    if (process.platform === 'darwin') {
        return { command: 'open', args: ['-a', 'Google Chrome', url] };
    }

    return { command: 'google-chrome', args: [url] };
}

export function openStarCineplexBookingUrl(value) {
    const url = validateStarCineplexBookingUrl(value);
    const { command, args } = getChromeCommand(url);

    return new Promise((resolve, reject) => {
        const chrome = spawn(command, args, { detached: true, stdio: 'ignore' });
        chrome.once('error', (error) => reject(new Error(`Could not launch Google Chrome: ${error.message}`, { cause: error })));
        chrome.once('spawn', () => {
            chrome.unref();
            resolve();
        });
    });
}
