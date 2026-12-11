# Archie ToDo

A lightweight multi-user WhatsApp task automation bot and dark-mode web dashboard running in a single Node.js process. Built for low-memory environments and Pterodactyl panels without heavy frontend bundlers.

## Overview & Workflow

Archie ToDo connects to WhatsApp via `@whiskeysockets/baileys` (v7) and persists per-user task sessions, daily reminder schedules, one-off reminders, and access controls in SQLite (`better-sqlite3`).

1. **Multi-User Isolation:** Each registered user has an isolated active session, task list, daily reminder schedule, one-off reminder queue, and session archive. Users can be added, renamed, enabled/disabled, or deleted live from the Web Dashboard without editing `.env` or restarting the server.
2. **Single & Multi-Line Capture:** Regular or forwarded messages (including multi-line shopping lists or captioned media) from an active user are recorded into that user's active session. Multi-line messages are split automatically per non-empty line with simple list prefixes (`- `, `• `, `1. `, `2) `, `[ ] `) stripped cleanly.
3. **Bulk Actions & Session Tidying (`rapihin`):** Users can complete, undo (`batal`), or delete (`hapus`) single or multiple task numbers in one transaction (`1 2 3 ok`, `1,2 hapus`), edit task text (`1 edit ...`), reset sessions, or run `rapihin` to archive completed (`done`) tasks while carrying remaining `pending` tasks into a fresh session renumbered from `1`.
4. **Daily & One-Off Reminders (Anti-Ban):** A timezone-aware scheduler reads each user's own IANA zone (`timezone` column, default `Asia/Jakarta`) and checks recurring daily schedules, `one_off_reminders` (`ingetin 30m ...`, `ingetin 16:30 ...`), and subscription expiry notices every minute, dispatching due messages sequentially with a randomized 3 to 8 second anti-ban delay between deliveries.
5. **Real-Time Subscription Control:** Users can run on `monthly` (30 days per month, expiring upon entering day 31), `custom` / trial (3, 7, 10, or custom days, or explicit expiry date and time in the user's own zone), or `permanent` plans. Expired accounts are blocked in real time on incoming messages and automatically deactivated by the scheduler, while extending reactivates access seamlessly.
6. **WAL-Safe Database Backup:** Admins can download an instant SQLite snapshot (`db.backup`) from the dashboard, and an automated weekly job sends a snapshot every Sunday at `03:00` in the server timezone (`DEFAULT_TIMEZONE`) as a WhatsApp document to `BACKUP_TARGET` (or the first active user).

## Key Features

### WhatsApp Bot
- **Baileys v7 Bridge:** Uses `useMultiFileAuthState` in `auth_info/` with automatic reconnection (stops only on `loggedOut`) and live QR code generation (Data URL for the dashboard + terminal fallback).
- **Baileys v7 JID Normalization & `chat_jid` Tracking:** Supports private chat JIDs (`remoteJid`, `remoteJidAlt`, `@s.whatsapp.net`, `@c.us`, `@lid`) with LID-to-phone-number lookup fallback, while strictly ignoring group (`@g.us`), `status@broadcast`, newsletter (`@newsletter`), self (`fromMe`), and stale messages older than 60 seconds during reconnects.
- **Dynamic Whitelist & Real-Time Subscription Gate (12h Cooldown):** Evaluates `is_active = 1` and subscription expiry (absolute timestamps, so any user timezone works) on every incoming message. Expired or disabled subscribed accounts receive at most one status notice per JID every 12 hours (reset automatically when extended), with repeat messages dropped silently without database writes. Permanently deactivated users are blocked silently (fail-closed).
- **Anti-Flood Rate Limiter & Input Abuse Guards:** Enforces an in-memory limit of 6 incoming messages per 15-second window per JID (triggering a 5-minute silent mute with periodic cache cleanup), rejects messages over 2000 characters, and caps multi-line task splitting at 25 lines per message to prevent SQLite flooding.
- **Automatic Schema Migration & Initial Seed:** Safe automatic schema migration for older `bot.db` files (including `users`, subscription columns defaulting legacy users to `permanent`, and `one_off_reminders`). Seeds initial users from `ALLOWED_NUMBERS` in `.env` when `users` is empty on startup.
- **Automated H-2 Renewal & Deactivation Notices:** Sends a one-time renewal reminder when a timed subscription reaches `<= 48` hours remaining (`H-2`), and automatically sets `is_active = 0` with a deactivation notice once `expires_at` passes, using a staggered 3-8 second anti-ban delay.
- **Subscription Self-Check (`paket` / `status`):** Users can check their active plan, start date, expiry date in their own timezone, remaining time, and subscription status directly over WhatsApp.
- **Bulk Commands & Multi-Line Splitting:** Supports multi-number operations (`1 2 3 ok`, `1,2,3 oke`, `1 2 hapus`, `1 2 batal`) with deduplication in a single SQLite transaction, plus automatic line-by-line splitting (up to 25 lines per message).
- **Session Tidying (`rapihin`):** Archives completed tasks to session history while moving unfinished `pending` tasks into a new active session numbered cleanly from `1`.
- **One-Off Reminders (`ingetin`):** Supports relative durations (`30m`, `2j`, `1j30m`) and specific 24-hour times (`16:30` or `16.30`) interpreted in the user's own timezone, automatically rolling over to tomorrow if the time has already passed today, plus listing and bulk cancellation.
- **Anti-Ban Staggered Delivery:** Sequential dispatch with a random 3-8 second delay whenever multiple daily or one-off reminders are due in the same minute.

### Web Dashboard
- **Password-Protected with Login Rate Limiting:** Guarded by `DASHBOARD_PASSWORD` using `HttpOnly`, `SameSite=Strict` session cookies. Limits failed login attempts to a maximum of 5 per IP within a 15-minute window (`HTTP 429`), resetting automatically on a successful login or after the window expires.
- **Multi-User & Subscription Management (`Pengguna` Tab):** Add and edit users with automatic phone normalization (`08xxx` or `+628xxx` to `628xxx`; numbers from other countries must carry their country code, e.g. `+6581234567`), pick a timezone per user (WIB, WITA, WIT, SGT, MYT, and other IANA zones), configure `Bulanan` (30 days/month), `Custom / Trial` (3/7/10-day quick presets, custom day counts, or an explicit expiry date/time in that user's zone), or `Permanen` plans, track real-time server-synced countdowns (`server_now`), inspect H-2 and Off notice states, extend access with `+1 Bulan` / `+7 Hari`, or trigger non-mutating `Test Notif H-2` / `Test Notif Off` checks.
- **Account Switcher & Session Controls:** Switch between registered users to add single/multi-line tasks, toggle completion, delete tasks, tidy completed tasks (`Rapihin sesi`), or archive the entire session (`Reset sesi`).
- **Daily & One-Off Reminder Management (`Pengingat` Tab):** Configure recurring daily `HH:MM` schedules in the selected user's timezone, send manual test reminders, and view, schedule, or cancel active one-off reminders per user.
- **One-Click & Weekly Automated Backup:** Download a WAL-safe SQLite snapshot directly via `Unduh Backup` in the top bar, plus automated weekly WhatsApp document backups every Sunday at `03:00` in the server timezone.
- **Zero-Bundler Dark UI:** Served directly by Express from `public/` using semantic HTML, custom CSS, Tailwind CSS CDN, and vanilla JavaScript.

## Tech Stack

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Runtime** | Node.js `>=20` (ESM) | Single-process execution |
| **Web Server** | `express` (`^5.3.0`) | Static hosting & REST API |
| **WhatsApp** | `@whiskeysockets/baileys` (`^7.0.0-rc14`) | WhatsApp Web socket & auth state |
| **Database** | `better-sqlite3` (`^13.2.0`) | Synchronous SQLite persistence & `db.backup()` snapshots |
| **Scheduler** | `node-cron` (`^4.6.0`) | Cron for server-level jobs; per-user timezone evaluation via `Intl` |
| **QR Code** | `qrcode` (`^1.5.4`) | Data URL & terminal QR rendering |
| **Logging** | `pino` (`^10.4.0`) | Structured JSON logging |
| **Config** | `dotenv` (`^18.0.10`) | `.env` environment loading |
| **Frontend** | HTML, Tailwind CSS CDN, Vanilla JS | Lightweight permanent dark-mode UI |

## Project Structure

```text
.
├── public/                 # Static frontend served by Express
│   ├── app.css             # Dark-mode design tokens and layout styles
│   ├── app.js              # Multi-user dashboard state, polling, and API handlers
│   ├── index.html          # Main dashboard shell
│   ├── login.html          # Login page
│   └── login.js            # Login form handler
├── src/                    # Backend modules
│   ├── auth.js             # Cookie session store and 15-minute IP login rate limiter
│   ├── bot.js              # Per-user command parser, 12h gate cooldown, length/line guards, ingetin
│   ├── config.js           # Environment config and Pino logger
│   ├── db.js               # SQLite schema, auto-migration, users, subscriptions, sessions, tasks, backup
│   ├── jid.js              # Baileys v7 JID normalization and dynamic SQLite user lookup
│   ├── scheduler.js        # Anti-ban subscription notices, daily/one-off reminders & weekly backup
│   ├── time.js             # Per-user timezone helpers (parts, wall-clock conversion, schedule parser)
│   └── whatsapp.js         # Baileys socket lifecycle, stale/source filters, anti-flood limiter, QR & sender
├── .env.example            # Environment variable template
├── .gitignore              # Ignores dependencies, secrets, auth, and DB/backup files
├── package.json            # Dependencies and start scripts
└── server.js               # Express app entry point and API routes
```

## WhatsApp Commands

Send messages from an active registered user's WhatsApp number (messages from the bot's own number with `fromMe: true` are ignored):

| Command | Example | Description |
| :--- | :--- | :--- |
| *Single / multi-line text* | `- Beli beras`<br>`- Telur ayam` | Adds up to 25 `pending` tasks per message (max 2000 chars, stripping list prefixes) and replies once with the recap. |
| `<nomor...> ok` / `oke` | `1 ok` / `1 2 3 ok` / `1,2,3 oke` | Marks one or multiple tasks as `done` (`✅`) in one transaction and reports any invalid numbers. |
| `<nomor...> batal` | `1 batal` / `1 2 batal` | Reverts one or multiple tasks from `done` back to `pending` (`❌`). |
| `<nomor> edit <teks baru>` | `1 edit beli kopi susu` | Updates the text of task #1 and sends the updated recap. |
| `<nomor...> hapus` | `2 hapus` / `1 2 hapus` | Soft-deletes one or multiple tasks in one transaction and sends the updated recap. |
| `rapihin` | `rapihin` | Archives completed (`done`) tasks to history and moves remaining `pending` tasks into a new session starting at #1. |
| `list` | `list` | Displays the user's current active session task recap. |
| `reset` | `reset` | Archives the user's entire current non-empty session and starts a fresh empty session. |
| `ingetin <durasi> <pesan>` | `ingetin 30m angkat jemuran`<br>`ingetin 2j minum obat`<br>`ingetin 1j30m cek oven` | Schedules a one-off reminder after a relative duration (`m` minutes, `j` hours). |
| `ingetin <HH:MM> <pesan>` | `ingetin 16:30 bayar listrik`<br>`ingetin 16.30 bayar listrik` | Schedules a one-off reminder at a specific time in the user's own timezone (automatically scheduled for tomorrow if already passed today). |
| `ingetin` / `ingetin list` | `ingetin list` | Lists the user's active (`pending`) one-off reminders with display numbers and schedule labels in their timezone. |
| `ingetin hapus <nomor...>` | `ingetin hapus 1` / `ingetin hapus 1 2` | Cancels one or multiple active one-off reminders by display number. |
| `jam` | `jam` | Shows the user's current daily reminder status (`Aktif` / `Mati`), timezone, and `HH:MM` schedule. |
| `jam on` / `jam off` | `jam on` | Enables or disables recurring daily reminders for the user. |
| `jam <HH:MM ...>` | `jam 08:00 13:30 20:00` | Updates the user's personal daily reminder schedule (24-hour `HH:MM` format, validated). |
| `paket` / `status` | `paket` | Displays the user's active plan, start time, expiry date in their timezone, remaining time, and status. |
| `menu` / `help` | `menu` | Displays the complete Indonesian command guide. |

## Environment Variables

Copy `.env.example` to `.env` and configure the values below:

| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `SERVER_PORT` | No | `3000` | HTTP server port (`PORT` is also supported; Pterodactyl sets `SERVER_PORT` automatically). |
| `DASHBOARD_PASSWORD` | Yes | *(empty)* | Password required to log into the web dashboard. Protected by a 5-attempt / 15-minute IP rate limit (`HTTP 429`). Login is disabled if empty. |
| `ALLOWED_NUMBERS` | No | *(empty)* | Comma-separated phone numbers seeded as initial active users when the `users` table is empty on startup. Subsequent user management is done via the Web Dashboard. |
| `BACKUP_TARGET` | No | First active user | Target phone number (`08xxx` / `628xxx`, or any country code such as `+6581234567`) to receive the automated weekly SQLite backup document every Sunday at `03:00` in the server timezone (`DEFAULT_TIMEZONE`). |
| `REMINDER_TARGET` | No | *(empty)* | Optional fallback phone number used only when migrating legacy single-user databases without `ALLOWED_NUMBERS`. |
| `DB_PATH` | No | `./bot.db` | Path to the SQLite database file. |
| `AUTH_DIR` | No | `./auth_info` | Directory for Baileys multi-file authentication state. |
| `LOG_LEVEL` | No | `info` | Pino logging level (`debug`, `info`, `warn`, `error`). |
| `DEFAULT_TIMEZONE` | No | `Asia/Jakarta` | IANA timezone for new users, the weekly backup job, and cron scheduling. Each user's own `timezone` column overrides it for reminders and notifications. |
| `COOKIE_SECURE` | No | `false` | Set to `true` when serving the dashboard behind an HTTPS reverse proxy. |

## Local Installation & Usage

1. **Clone the repository and install dependencies:**
   ```bash
   git clone https://github.com/reykadiva/Archie-ToDo.git
   cd Archie-ToDo
   npm install
   ```

2. **Configure environment variables:**
   ```bash
   cp .env.example .env
   ```
   Edit `.env` and set a strong `DASHBOARD_PASSWORD` (and optionally initial `ALLOWED_NUMBERS` and `BACKUP_TARGET`).

3. **Start the application:**
   ```bash
   npm start
   ```
   For development with auto-restart on file changes:
   ```bash
   npm run dev
   ```

4. **Pair WhatsApp & Manage Users:**
   Open `http://localhost:3000` in your browser, log in with `DASHBOARD_PASSWORD`, scan the live QR code, and manage users in the **Pengguna** tab.

## Deploying on Pterodactyl Panel

This project runs out of the box on a Node.js Pterodactyl egg:

1. **Node.js Version:** Use a Node.js `>=20` Docker image (`engines.node >= 20`).
2. **Startup Command:** Set the startup command to `npm start`.
3. **Port Binding:** The server automatically reads `process.env.SERVER_PORT` injected by Pterodactyl and binds to `0.0.0.0`.
4. **Environment Configuration:** Upload your `.env` file (or configure variables if your egg maps them into `.env`).
5. **Persistent Storage:** Ensure the `auth_info/` directory and the SQLite database files (`bot.db`, `bot.db-wal`, `bot.db-shm`) reside in the server's persistent container directory (`/home/container`) so your WhatsApp login session, registered users, one-off reminders, and task history survive restarts. You can also download manual backups anytime from the **Unduh Backup** button in the dashboard.

## Security Notes

Never commit or share sensitive runtime files. The included `.gitignore` excludes:
- `node_modules/`
- `.env` (contains `DASHBOARD_PASSWORD`, `ALLOWED_NUMBERS`, and `BACKUP_TARGET`)
- `auth_info/` (contains live WhatsApp session keys)
- `*.db`, `*.db-wal`, `*.db-shm`, `*.sqlite`, `*.sqlite3`, `*.sqlite-wal`, `*.sqlite-shm`, `*backup*.db*`, `*.tmp` (SQLite database, WAL/SHM journals, and temporary backup snapshots)
- `*.log`, `*.zip`

If you expose the dashboard over a public domain using a reverse proxy (Nginx, Caddy, or Cloudflare), terminate TLS at the proxy and set `COOKIE_SECURE=true` in `.env`.
