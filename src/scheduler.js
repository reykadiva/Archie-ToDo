import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import cron from 'node-cron';
import { config, log } from './config.js';
import {
  createBackupSnapshot,
  deactivateExpiredUser,
  getUserById,
  getUserByPhone,
  listActiveUsers,
  listDueOneOffReminders,
  listOneOffReminders,
  listSubscriptionUsers,
  markExpiredNotified,
  markOneOffReminderSent,
  markRenewalNotified,
  normalizePhone,
  recordUserReminderResult,
  updateUserReminders,
} from './db.js';
import { buildExpiredNotice, buildRenewalNotice, formatOneOffDelivery, pendingReminder } from './bot.js';
import { numberToJid } from './jid.js';
import {
  RENEWAL_NOTICE_MS,
  describeSubscription,
  toZonedIso,
  zoneLabel,
  zonedParts,
} from './time.js';
import { sendDocument, sendToUser } from './whatsapp.js';

let reminderJob = null;
let backupJob = null;
let lastTickKey = '';
let tickRunning = false;

function currentSlot(date = new Date(), tz = config.timezone) {
  const p = zonedParts(date, tz);
  return { hhmm: p.hhmm, key: `${p.ymd} ${p.hhmm}`, stamp: p.stamp };
}

// Jeda acak 3.000 - 8.000 ms antar pengiriman pesan untuk mencegah deteksi spam WhatsApp.
export function randomAntiBanDelayMs() {
  return Math.floor(3000 + Math.random() * 5001);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function antiBanDelay(context = {}) {
  const delayMs = randomAntiBanDelayMs();
  log.info({ ...context, delayMs }, 'jeda anti-ban sebelum pengiriman berikutnya');
  await sleep(delayMs);
}

export function getUserReminderState(userId) {
  const user = getUserById(userId);
  if (!user) throw new Error('Pengguna tidak ditemukan.');
  return {
    userId: user.id,
    name: user.name,
    phone: user.phone,
    chat_jid: user.chat_jid || numberToJid(user.phone),
    is_active: user.is_active,
    enabled: user.reminder_enabled,
    times: user.reminder_times,
    last: user.reminder_last,
    oneOffReminders: listOneOffReminders(user.id),
    timezone: user.timezone,
  };
}

export function saveUserReminderSettings(userId, { enabled, times }) {
  updateUserReminders(userId, { enabled, times });
  return getUserReminderState(userId);
}

export async function runUserReminder(userId, { label, force = false, sendFn = sendToUser, nowDate = new Date() } = {}) {
  const user = getUserById(userId);
  if (!user) return { sent: false, reason: 'Pengguna tidak ditemukan.' };
  if (!force && !user.is_active) return { sent: false, reason: 'Akses pengguna sedang nonaktif.' };
  if (!force && describeSubscription(user, nowDate).expired) {
    return { sent: false, reason: 'Masa aktif langganan pengguna telah habis.' };
  }
  if (!force && !user.reminder_enabled) return { sent: false, reason: 'Pengingat pengguna dimatikan.' };

  const text = pendingReminder(user.id, label);
  if (!text) return { sent: false, reason: 'Tidak ada tugas pending di sesi aktif pengguna ini.' };

  const targetJid = user.chat_jid || numberToJid(user.phone);
  const record = { at: new Date().toISOString(), label, target: targetJid, ok: true, error: null };
  try {
    await sendFn(user, text);
  } catch (err) {
    record.ok = false;
    record.error = err.message;
  }
  recordUserReminderResult(user.id, record);
  if (!record.ok) {
    log.warn({ userId: user.id, phone: user.phone, err: record.error }, 'pengingat gagal terkirim');
    return { sent: false, reason: record.error };
  }
  log.info({ userId: user.id, phone: user.phone, label }, 'pengingat terkirim');
  return { sent: true };
}

// Kirim pesan uji notifikasi masa aktif. Tidak menulis apa pun ke database, jadi langganan asli tetap utuh.
export async function sendSubscriptionTestNotice(userId, kind, { nowDate = new Date(), sendFn = sendToUser } = {}) {
  const user = getUserById(userId);
  if (!user) return { sent: false, reason: 'Pengguna tidak ditemukan.' };
  if (kind !== 'h2' && kind !== 'off') return { sent: false, reason: 'Jenis notifikasi uji tidak dikenal.' };

  // Pengguna permanen tidak punya tanggal berakhir, jadi pesan uji memakai contoh 48 jam dari sekarang.
  const sample = describeSubscription(user, nowDate).permanent
    ? {
        ...user,
        subscription_type: 'custom',
        expires_at: toZonedIso(new Date(nowDate.getTime() + RENEWAL_NOTICE_MS), user.timezone),
      }
    : user;
  const text =
    kind === 'h2'
      ? buildRenewalNotice(sample, nowDate, { test: true })
      : buildExpiredNotice(sample, { test: true });

  try {
    await sendFn(user, text);
    return { sent: true };
  } catch (err) {
    log.warn({ userId: user.id, kind, err: err.message }, 'notifikasi uji gagal terkirim');
    return { sent: false, reason: err.message };
  }
}

// Dua pengecekan realtime untuk pengguna non-permanen: auto-off saat lewat expires_at, dan notifikasi H-2.
export async function processSubscriptionNotices({
  nowDate = new Date(),
  initialDispatched = 0,
  sendFn = sendToUser,
  delayFn = antiBanDelay,
} = {}) {
  let dispatched = initialDispatched;
  const result = { deactivated: 0, expiredNotified: 0, renewalNotified: 0, dispatched };
  const candidates = listSubscriptionUsers();

  for (const user of candidates) {
    const info = describeSubscription(user, nowDate);
    if (!info.expired) continue;

    if (user.is_active && deactivateExpiredUser(user.id)) {
      result.deactivated++;
      log.info({ userId: user.id, phone: user.phone, expiresAt: user.expires_at }, 'langganan berakhir, layanan dinonaktifkan');
    }
    if (user.expired_notified_at) continue;

    if (dispatched > 0) await delayFn({ userId: user.id, kind: 'expired' });
    try {
      await sendFn(user, buildExpiredNotice(user));
      markExpiredNotified(user.id, nowDate, user.timezone);
      dispatched++;
      result.expiredNotified++;
    } catch (err) {
      log.warn({ userId: user.id, err: err.message }, 'notifikasi layanan dinonaktifkan gagal, dicoba lagi menit berikutnya');
    }
  }

  for (const user of candidates) {
    const info = describeSubscription(user, nowDate);
    if (info.expired || !user.is_active || user.renewal_notified_at) continue;
    if (info.remaining_ms > RENEWAL_NOTICE_MS) continue;

    if (dispatched > 0) await delayFn({ userId: user.id, kind: 'renewal' });
    try {
      await sendFn(user, buildRenewalNotice(user, nowDate));
      markRenewalNotified(user.id, nowDate, user.timezone);
      dispatched++;
      result.renewalNotified++;
    } catch (err) {
      log.warn({ userId: user.id, err: err.message }, 'notifikasi perpanjangan gagal, dicoba lagi menit berikutnya');
    }
  }

  result.dispatched = dispatched;
  return result;
}

export async function processDueOneOffReminders({
  nowDate = new Date(),
  initialDispatched = 0,
  sendFn = sendToUser,
  delayFn = async () => sleep(randomAntiBanDelayMs()),
} = {}) {
  const dueItems = listDueOneOffReminders(nowDate);
  let dispatched = initialDispatched;
  let sentCount = 0;

  for (const item of dueItems) {
    const user = getUserById(item.user_id);
    if (!user || !user.is_active || describeSubscription(user, nowDate).expired) continue;

    if (dispatched > 0) {
      await delayFn(item);
    }

    try {
      await sendFn(user, formatOneOffDelivery(item));
      markOneOffReminderSent(item.id);
      dispatched++;
      sentCount++;
      log.info({ reminderId: item.id, userId: user.id, phone: user.phone }, 'pengingat sekali jalan terkirim');
    } catch (err) {
      dispatched++;
      log.warn(
        { reminderId: item.id, userId: user.id, phone: user.phone, err: err.message },
        'pengingat sekali jalan gagal terkirim, akan dicoba lagi saat terhubung',
      );
    }
  }

  return { checked: dueItems.length, sent: sentCount, dispatched };
}

function resolveBackupRecipient() {
  const envPhone = normalizePhone(config.backupTarget);
  if (envPhone) {
    const matched = getUserByPhone(envPhone);
    return {
      jid: matched?.chat_jid || numberToJid(envPhone),
      label: matched ? `${matched.name} (+${matched.phone})` : `+${envPhone}`,
    };
  }
  const firstActive = listActiveUsers()[0];
  if (!firstActive) return null;
  return {
    jid: firstActive.chat_jid || numberToJid(firstActive.phone),
    label: `${firstActive.name} (+${firstActive.phone})`,
  };
}

export async function runWeeklyBackup() {
  const recipient = resolveBackupRecipient();
  if (!recipient) {
    log.warn('auto-backup mingguan dilewati: tidak ada BACKUP_TARGET maupun pengguna aktif');
    return { sent: false, reason: 'Tidak ada nomor tujuan backup.' };
  }

  const { stamp } = currentSlot(new Date(), config.timezone);
  const zone = zoneLabel(config.timezone);
  const fileName = `archie-todo-backup-${stamp}.db`;
  const tempPath = path.join(os.tmpdir(), `${fileName}-${process.pid}-${Date.now()}`);

  try {
    await createBackupSnapshot(tempPath);
    await sendDocument(
      recipient.jid,
      tempPath,
      fileName,
      `Backup otomatis mingguan database Archie ToDo (${stamp} ${zone}).`,
    );
    log.info({ target: recipient.label, fileName }, 'auto-backup mingguan terkirim');
    return { sent: true, target: recipient.label, fileName };
  } catch (err) {
    log.error({ err, target: recipient.label }, 'auto-backup mingguan gagal');
    return { sent: false, reason: err.message };
  } finally {
    await fs.rm(tempPath, { force: true }).catch(() => {});
  }
}

// Satu putaran per menit. Jam pengingat harian dibaca dari zona waktu masing-masing pengguna.
// Langganan diproses lebih dulu agar pengguna yang baru habis tidak ikut menerima pengingat.
export async function processTick({ nowDate = new Date(), sendFn = sendToUser, delayFn = antiBanDelay } = {}) {
  const subscription = await processSubscriptionNotices({ nowDate, sendFn, delayFn });
  let dispatched = subscription.dispatched;

  const dueUsers = listActiveUsers()
    .filter((user) => user.reminder_enabled && !describeSubscription(user, nowDate).expired)
    .map((user) => ({ user, hhmm: zonedParts(nowDate, user.timezone).hhmm }))
    .filter(({ user, hhmm }) => user.reminder_times.includes(hhmm));

  for (const { user, hhmm } of dueUsers) {
    const label = `${hhmm} ${zoneLabel(user.timezone)}`;
    if (dispatched > 0 && pendingReminder(user.id, label)) {
      await delayFn({ userId: user.id, kind: 'daily' });
    }
    try {
      const result = await runUserReminder(user.id, { label, sendFn, nowDate });
      if (result.sent) dispatched++;
    } catch (err) {
      log.error({ err, userId: user.id }, 'pengingat pengguna gagal dijalankan');
    }
  }

  const oneOff = await processDueOneOffReminders({ nowDate, initialDispatched: dispatched, sendFn, delayFn });
  return { subscription, oneOff };
}

async function tick() {
  const nowDate = new Date();
  const { key } = currentSlot(nowDate, config.timezone);
  if (key === lastTickKey || tickRunning) return;
  lastTickKey = key;
  tickRunning = true;

  try {
    await processTick({ nowDate });
  } finally {
    tickRunning = false;
  }
}

export function applySchedule() {
  if (reminderJob) reminderJob.stop();
  if (backupJob) backupJob.stop();

  reminderJob = cron.schedule(
    '* * * * *',
    () => {
      tick().catch((err) => log.error({ err }, 'tick scheduler error'));
    },
    { timezone: config.timezone },
  );

  // Auto-backup mingguan setiap hari Minggu pukul 03:00 pada zona waktu server.
  backupJob = cron.schedule(
    '0 3 * * 0',
    () => {
      runWeeklyBackup().catch((err) => log.error({ err }, 'weekly backup error'));
    },
    { timezone: config.timezone },
  );

  log.info(
    { timezone: config.timezone },
    'scheduler aktif: pengingat harian mengikuti zona tiap pengguna, pengingat sekali jalan, masa aktif langganan, dan auto-backup mingguan',
  );
}
