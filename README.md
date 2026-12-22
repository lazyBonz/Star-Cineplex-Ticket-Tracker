# Star Cineplex Ticket Tracker

A local, single-user ticket watcher for [Star Cineplex](https://starcineplex.com/showtimes). It monitors selected movies and branches, sends alerts to **Telegram**, **Discord**, and/or **WhatsApp**, and can hand a matched booking link to regular Chrome so the included seat-assistant extension can pick the most central available seats.

> This is an unofficial personal project and is not affiliated with or endorsed by Star Cineplex. See [Disclaimer](#disclaimer).

![Star Cineplex Ticket Tracker overview](assets/tui-screenshot.webp)

## Features

- **Interactive 6-step terminal wizard (`tracker-tui.mjs`)**
  - **Saved setup / resume**: Saves branches, movies, alert apps, and scan interval to `tracker.config.json`. Press Enter on the next launch to resume, or run `npm run resume` to skip the prompt.
  - **Branch and hall selection**: Track one branch and hall, or press `m` to track multiple branches in fallback priority order (one hall per branch).
  - **Live movie fetching**: Scrapes upcoming titles from the Coming Soon page, with support for adding custom movie title keywords.
  - **Multi-channel notifications**: Telegram Bot API, Discord webhooks, and WhatsApp Cloud API (up to three recipients).
  - **Live terminal monitor**: Shows scan status, next check, activity log, and session uptime. Press `r` to check now, `q` or `Ctrl+C` to quit.
  - **Match alarm sound**: On the first showtime match, plays an optional audio file configured with `MATCH_SOUND_PATH` in the background (Windows uses a hidden WPF player; macOS uses `afplay`; Linux uses `ffplay`, `mpv`, or VLC).
- **Optional browser dashboard (`dashboard.html`)**: While the monitor is running, open `http://localhost:3000`. It shows booking target, alert channels, scan interval, next-scan countdown, session uptime, movie filters, and recent activity. Use **Check now** to request an immediate scan. The dashboard binds to loopback only, shows no credentials, and requires port 3000 to be free.
- **Date-aware showtime alerts**: Checks Now Showing first, then scans listed showtime dates from `SHOWTIME_START_DATE`. The scan window is hardcoded to **10:00 AM–12:00 AM (midnight)**; eligible showtimes are ranked by closeness to `SHOWTIME_TARGET_TIME` (default 4:00 PM) and the best match is opened.
- **Local Chrome booking assistance**: On a match, the monitor sends alerts, stops monitoring, and opens the official booking link in regular Chrome. The seat-assistant extension waits up to 2 seconds for Cloudflare verification, waits for the seat map to stabilize, confirms seat selections, and tries the most central available block from `booking.config.json`. If no seat block is available, it tries the next configured branch. Verification, sign-in, seat review, and payment remain manual.

## Dashboard preview

![Star Cineplex Ticket Tracker local dashboard](assets/dashboard-screenshot.jpeg)

## Prerequisites

- **Node.js** v24 or higher recommended
- **npm**
- **Google Chrome** for the booking handoff and seat-assistant extension
- An audio player for the optional match alarm: built-in on Windows/macOS; `ffplay`, `mpv`, or VLC on Linux

## Installation

1. Clone the repository:

   ```bash
   git clone https://github.com/lazyBonz/Star-Cineplex-Ticket-Tracker.git
   cd Star-Cineplex-Ticket-Tracker
   ```

2. Install dependencies and Playwright's Chromium browser:

   ```bash
   npm install
   npx playwright install chromium
   ```

3. Create your local configuration files from the templates:

   ```bash
   cp .env.example .env
   cp booking.config.example.json booking.config.json
   ```

   On Windows PowerShell, use:

   ```powershell
   Copy-Item .env.example .env
   Copy-Item booking.config.example.json booking.config.json
   ```

   `.env`, `booking.config.json`, and `tracker.config.json` are ignored by Git, so your credentials and preferences stay local. The setup wizard can write `.env` and `tracker.config.json` for you; `booking.config.json` can be edited manually later.

4. *(Optional)* Install the Chrome seat-assistant extension: open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select the `chrome-seat-assistant` folder.

## How to Use

### Start the setup wizard

```bash
npm run setup
```

The wizard walks through six steps:

1. **Select branch and hall**: Choose a branch and one hall. Press `m` to track multiple branches, enter the branch count, then choose one branch and one hall per entry. Entry order is fallback priority.
2. **Select movie(s)**: Toggle fetched Coming Soon titles with number keys, press `a` to add a title manually, then press `y`.
3. **Select notification app(s)**: Choose Telegram, Discord, and/or WhatsApp, then press `y`.
4. **Enter credentials**: Provide credentials for the selected channels. WhatsApp recipient numbers are read only from `WA_TO_NUMBER`, `WA_TO_NUMBER_2`, and `WA_TO_NUMBER_3` in `.env`; the wizard never prompts for them. Entered values are saved to `.env`.
5. **Set check interval**: Enter `0.15` minutes (9 seconds), `0.5` minutes (30 seconds), or a whole number from `1` to `30` minutes.
6. **Confirm Chrome handoff**: When a match is found, the monitor opens the booking page in regular Chrome and the extension attempts seat selection. Complete Cloudflare verification, sign-in, seat review, and payment manually in Chrome.

### Resume a saved setup

Choices are saved to `tracker.config.json` (no credentials). On the next launch:

```bash
npm run setup
```

- Press **Enter** or **1** to resume immediately.
- Press **2** to rerun the wizard and overwrite the saved setup.

Skip the prompt entirely with:

```bash
npm run resume
```

On Windows, you can also double-click `resume-tracker.bat`. To force a fresh setup instead, run `npm run new`.

After setup, the local monitor starts immediately and serves the dashboard at `http://localhost:3000` while running. The Chrome handoff only works while this local process is running.

### Showtime search

- The scan window is hardcoded to **10:00 AM–12:00 AM (midnight)**. `SHOWTIME_WINDOW_START` and `SHOWTIME_WINDOW_END` are not used by the tracker.
- Set `SHOWTIME_START_DATE` (`YYYY-MM-DD`) to skip earlier showtime dates; leave it empty to scan all listed dates.
- Showtimes are ranked by closeness to `SHOWTIME_TARGET_TIME` (default `16:00`, i.e. 4:00 PM) across scanned dates.
- Previously listed movies are scanned again; there is no duplicate-alert cache.

### Seat selection priority

`booking.config.json` uses a centered seat strategy:

- `group_size`: number of adjacent seats to select (default `3`).
- `seat_min` / `seat_max`: inclusive seat-number bounds for every row (default `3`–`16`).
- `row_priority`: row order (default `J`, `H`, `G`, `K`, `L`, `M`, `N`).

For each centrality step, the extension checks every row in `row_priority` before shifting outward. With 3 seats in the 3–16 range, the first block is `09–11`; then `08–10`, `10–12`, `07–09`, and so on. When two blocks are equally central, the right-hand block is tried first. Seats are never selected outside `seat_min`–`seat_max`.

### Branch priority

Press `m` on the branch list to track multiple branches. Enter the count (2 or more), then pick a branch and exactly one hall for each entry. Each branch can be selected once, and entry order is fallback priority:

1. The monitor finds the closest eligible showtime at the first branch and opens its booking page.
2. If the extension cannot find an available seat block there, it tries the next branch's booking page.
3. It stops at the first branch where seats are selected.

Press `b` while entering a hall to change that branch, or while entering a branch number to cancel multi-branch setup.

### Release-window burst mode

During `BURST_WINDOW_START`–`BURST_WINDOW_END`, the monitor scans at `BURST_INTERVAL_MINUTES` instead of the normal interval, then returns to the normal interval. Defaults are disabled (`BURST_WINDOW_ENABLED=false`) with a `18:00`–`19:00` window at `0.15` minutes (9 seconds). Enable it in `.env` and adjust the window for known ticket-release times. The burst window is shown in the terminal monitor and dashboard.

## Environment Variables

Local runs load variables from `.env` (ignored by Git). Copy `.env.example` to get started:

```env
# --- Telegram ---
TG_BOT_TOKEN=
TG_CHAT_ID=

# --- Discord ---
DISCORD_WEBHOOK=

# --- WhatsApp (Meta Cloud API) ---
WA_ACCESS_TOKEN=
WA_PHONE_NUMBER_ID=
WA_TO_NUMBER=
WA_TO_NUMBER_2=
WA_TO_NUMBER_3=

# --- Showtime search (optional) ---
SHOWTIME_TARGET_TIME=16:00
SHOWTIME_START_DATE=
MATCH_SOUND_PATH=

# --- Release-window burst mode (optional) ---
BURST_WINDOW_ENABLED=false
BURST_WINDOW_START=18:00
BURST_WINDOW_END=19:00
BURST_INTERVAL_MINUTES=0.15
```

- WhatsApp recipients are env-only: set any of `WA_TO_NUMBER`, `WA_TO_NUMBER_2`, or `WA_TO_NUMBER_3`; alerts are sent to every configured recipient. Duplicate numbers are deduplicated.
- `MATCH_SOUND_PATH` is an optional absolute path to an audio file (for example `C:\Users\you\Music\alarm.m4a`). Playback runs in the background: Windows uses `play-match-sound.ps1` (PowerShell + WPF `MediaPlayer`), macOS uses `afplay`, and Linux uses `ffplay`, `mpv`, or VLC if available. If the file is missing or playback cannot start, the tracker logs a warning and continues.
- `EMAIL` and `PASSWORD` are not used by the current monitor; sign-in is handled manually in Chrome.

## Testing

```bash
npm test
```

The test suite covers seat priority, showtime ranking and date handling, settings validation, burst scheduling, Chrome handoff validation, and the seat-assistant extension. GitHub Actions runs `npm test` on pushes to `main` and on pull requests.

## Project Structure

- `tracker-tui.mjs` — Interactive terminal wizard, saved-setup resume, local monitor, and dashboard server
- `play-match-sound.ps1` — Hidden Windows PowerShell/WPF player for the optional match alarm
- `tracker-settings.mjs` — Loads, validates, and saves resumable setup choices
- `dashboard.html` — Single-page browser dashboard
- `auto-book.mjs` — Opens a matched booking link in Chrome and coordinates seat selection with the extension
- `chrome-seat-assistant/` — Chrome extension that reads the local seat config and clicks seats on the booking page
- `chrome-handoff.mjs` — Validates Star Cineplex links and opens them in Chrome
- `scan-interval.mjs` — Validates the configured scan interval
- `burst-window.mjs` — Release-window burst scheduling and validation
- `showtime-window.mjs` — Parses the showtime target and fallback window settings
- `showtime-date.mjs` — Parses showtime date labels and the optional scan start date
- `showtime-checker.mjs` — Playwright movie and showtime tracking
- `booking-config.mjs` — Loads seat rules from `booking.config.json`
- `seat-priority.mjs` — Builds the middle-out seat block priority
- `booking.config.example.json` — Example seat preferences
- `assets/` — Dashboard background and favicon
- `tests/` — Node test suite
- `resume-tracker.bat` — Windows quick launcher for the saved setup

Local-only files (ignored by Git): `.env`, `tracker.config.json`, `booking.config.json`.

## Disclaimer

This project is provided for personal, educational use only and is not affiliated with, endorsed by, or sponsored by Star Cineplex. Use it at your own risk and comply with Star Cineplex's terms of service and all applicable laws. Do not use it for bulk purchasing, ticket resale, or abuse of the booking system. Website markup and anti-bot protections can change at any time and may break the tracker or seat selection. Always review seat selection, booking details, and payment manually.

## License

Released under the [ISC License](LICENSE).
