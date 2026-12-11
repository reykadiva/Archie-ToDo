import 'dotenv/config';
import path from 'node:path';
import pino from 'pino';
import { DEFAULT_TZ, isValidTimeZone } from './time.js';

const root = process.cwd();

// Zona default server: dipakai untuk pengguna baru, auto-backup mingguan, dan penjadwalan cron.
// Zona per pengguna diatur di database dan menimpa nilai ini untuk pengingat mereka.
const envTimezone = process.env.DEFAULT_TIMEZONE?.trim();
const timezone = envTimezone && isValidTimeZone(envTimezone) ? envTimezone : DEFAULT_TZ;

export const config = {
  port: Number(process.env.SERVER_PORT || process.env.PORT || 3000),
  password: process.env.DASHBOARD_PASSWORD || '',
  dbPath: path.resolve(root, process.env.DB_PATH || './bot.db'),
  authDir: path.resolve(root, process.env.AUTH_DIR || './auth_info'),
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  timezone,
  allowed: parseNumbers(process.env.ALLOWED_NUMBERS),
  reminderTarget: (process.env.REMINDER_TARGET || '').replace(/\D/g, ''),
  backupTarget: (process.env.BACKUP_TARGET || '').replace(/\D/g, ''),
};

function parseNumbers(raw = '') {
  const digits = raw
    .split(/[,;\s]+/)
    .map((s) => s.replace(/\D/g, ''))
    .filter(Boolean);
  return [...new Set(digits)];
}

export const log = pino({ level: process.env.LOG_LEVEL || 'info' });
