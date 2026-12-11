import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { config, log } from './src/config.js';
import * as db from './src/db.js';
import { isAuthed, lockedFor, login, logout as authLogout, sessionCookie } from './src/auth.js';
import { parseTaskLines } from './src/bot.js';
import { parseOneOffSchedule } from './src/time.js';
import * as wa from './src/whatsapp.js';
import {
  applySchedule,
  getUserReminderState,
  runUserReminder,
  saveUserReminderSettings,
  sendSubscriptionTestNotice,
} from './src/scheduler.js';

const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const PUBLIC_PATHS = new Set(['/login', '/login.js', '/app.css', '/favicon.ico']);
const MAX_TASK_INPUT = 4000;

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
  });
  if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
  next();
});
app.use(express.json({ limit: '16kb' }));

app.get('/favicon.ico', (req, res) => res.status(204).end());

app.post('/api/auth/login', (req, res) => {
  const wait = lockedFor(req.ip);
  if (wait) {
    const mins = Math.ceil(wait / 60);
    return res
      .status(429)
      .json({ error: `Terlalu banyak percobaan login gagal (maks 5x / 15 menit). Coba lagi dalam ${wait} detik (~${mins} menit).` });
  }
  if (!config.password) {
    return res.status(503).json({ error: 'DASHBOARD_PASSWORD belum diisi di .env, login dinonaktifkan.' });
  }
  const token = login(req.ip, req.body?.password);
  if (!token) {
    const locked = lockedFor(req.ip);
    if (locked) {
      return res
        .status(429)
        .json({ error: `Percobaan gagal mencapai batas 5 kali. Akun dikunci sementara selama ${locked} detik (15 menit).` });
    }
    return res.status(401).json({ error: 'Password salah.' });
  }
  res.set('Set-Cookie', sessionCookie(token));
  res.json({ ok: true });
});

app.use((req, res, next) => {
  if (PUBLIC_PATHS.has(req.path)) return next();
  if (isAuthed(req)) return next();
  if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Belum login' });
  res.redirect('/login');
});

app.get('/login', (req, res) => {
  if (isAuthed(req)) return res.redirect('/');
  res.sendFile(path.join(publicDir, 'login.html'));
});

app.post('/api/auth/logout', (req, res) => {
  authLogout(req);
  res.set('Set-Cookie', sessionCookie('', 0));
  res.json({ ok: true });
});

app.get('/api/status', (req, res) => {
  const { state, qr, me, updatedAt } = wa.status;
  const users = db.listUsers();
  const activeCount = users.filter((u) => u.is_active).length;
  res.json({
    wa: { state, qr, me, updatedAt },
    allowedCount: activeCount,
    totalUsers: users.length,
  });
});

app.post('/api/wa/logout', async (req, res) => {
  await wa.logout();
  res.json({ ok: true });
});

app.post('/api/wa/reconnect', async (req, res) => {
  await wa.reconnect();
  res.json({ ok: true });
});

/* API Manajemen Pengguna */

// server_now membuat klien menghitung mundur sisa langganan dengan jam server, bukan jam perangkat.
function usersPayload(extra = {}, userId = null) {
  const users = db.listUsers();
  const payload = { ...extra, users, server_now: new Date().toISOString() };
  if (userId != null) payload.user = users.find((u) => u.id === Number(userId)) || null;
  return payload;
}

app.get('/api/users', (req, res) => {
  res.json(usersPayload());
});

app.post('/api/users/:id/extend', (req, res) => {
  try {
    const id = Number(req.params.id);
    db.extendSubscription(id, { months: req.body?.months, days: req.body?.days });
    res.json(usersPayload({}, id));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/users/:id/test-notice', async (req, res) => {
  const id = Number(req.params.id);
  const kind = req.body?.kind;
  if (kind !== 'h2' && kind !== 'off') {
    return res.status(400).json({ error: 'Jenis notifikasi uji harus h2 atau off.' });
  }
  if (!db.getUserById(id)) return res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
  res.json(await sendSubscriptionTestNotice(id, kind));
});

app.post('/api/users', (req, res) => {
  try {
    const user = db.createUser({
      name: req.body?.name,
      phone: req.body?.phone,
      plan: req.body?.plan,
      timezone: req.body?.timezone,
    });
    res.status(201).json(usersPayload({}, user.id));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.patch('/api/users/:id', (req, res) => {
  try {
    const user = db.updateUser(Number(req.params.id), {
      name: req.body?.name,
      phone: req.body?.phone,
      is_active: req.body?.is_active,
      plan: req.body?.plan,
      timezone: req.body?.timezone,
    });
    res.json(usersPayload({}, user.id));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/users/:id', (req, res) => {
  try {
    const removed = db.deleteUser(Number(req.params.id));
    res.json(usersPayload({ removed }));
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

/* Helper Resolusi Pengguna */

function resolveTargetUser(req, res) {
  const rawId = req.query.userId ?? req.body?.userId;
  let user = null;
  if (rawId !== undefined && rawId !== '') {
    user = db.getUserById(Number(rawId));
    if (!user) {
      res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
      return null;
    }
    return user;
  }
  const all = db.listUsers();
  if (all.length === 0) {
    res.status(404).json({ error: 'Belum ada pengguna terdaftar. Tambahkan pengguna dulu di tab Pengguna.' });
    return null;
  }
  return all[0];
}

function taskState(user) {
  const session = db.activeSession(user.id);
  const tasks = db.listTasks(user.id, session.id);
  return {
    user: { id: user.id, name: user.name, phone: user.phone, is_active: user.is_active },
    session: { id: session.id, created_at: session.created_at },
    tasks,
  };
}

app.get('/api/tasks', (req, res) => {
  const user = resolveTargetUser(req, res);
  if (!user) return;
  res.json(taskState(user));
});

app.post('/api/tasks', (req, res) => {
  const user = resolveTargetUser(req, res);
  if (!user) return;
  const raw = typeof req.body?.text === 'string' ? req.body.text : '';
  if (raw.length > MAX_TASK_INPUT) return res.status(400).json({ error: `Maksimal ${MAX_TASK_INPUT} karakter.` });
  const lines = parseTaskLines(raw);
  if (lines.length === 0) return res.status(400).json({ error: 'Tulis isi tugas dulu.' });
  db.addTasksBatch(user.id, lines, 'dashboard');
  res.status(201).json({ added: lines.length, ...taskState(user) });
});

app.patch('/api/tasks/:id', (req, res) => {
  const user = resolveTargetUser(req, res);
  if (!user) return;
  const status = req.body?.status;
  if (status !== 'done' && status !== 'pending') return res.status(400).json({ error: 'Status tidak valid.' });
  const updated = db.setTaskStatus(user.id, Number(req.params.id), status);
  if (!updated) return res.status(404).json({ error: 'Tugas tidak ditemukan di sesi aktif pengguna ini.' });
  res.json(taskState(user));
});

app.delete('/api/tasks/:id', (req, res) => {
  const user = resolveTargetUser(req, res);
  if (!user) return;
  const removed = db.softDeleteTask(user.id, Number(req.params.id));
  if (!removed) return res.status(404).json({ error: 'Tugas tidak ditemukan di sesi aktif pengguna ini.' });
  res.json(taskState(user));
});

app.post('/api/session/tidy', (req, res) => {
  const user = resolveTargetUser(req, res);
  if (!user) return;
  const result = db.tidySession(user.id);
  const message = result.tidied
    ? `Sesi dirapikan: ${result.doneCount} tugas selesai diarsipkan ke riwayat, ${result.movedCount} tugas belum selesai dipindah ke sesi baru.`
    : 'Belum ada tugas selesai yang perlu dirapikan.';
  res.json({ ...result, message, ...taskState(user) });
});

app.post('/api/session/reset', (req, res) => {
  const user = resolveTargetUser(req, res);
  if (!user) return;
  const result = db.resetSession(user.id);
  res.json({ ...result, ...taskState(user) });
});

app.get('/api/sessions/archived', (req, res) => {
  const user = resolveTargetUser(req, res);
  if (!user) return;
  res.json({
    user: { id: user.id, name: user.name, phone: user.phone },
    sessions: db.archivedSessions(user.id),
  });
});

app.get('/api/reminders', (req, res) => {
  const user = resolveTargetUser(req, res);
  if (!user) return;
  res.json(getUserReminderState(user.id));
});

app.put('/api/reminders', (req, res) => {
  const user = resolveTargetUser(req, res);
  if (!user) return;
  try {
    const state = saveUserReminderSettings(user.id, {
      enabled: req.body?.enabled,
      times: req.body?.times,
    });
    res.json(state);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/reminders/test', async (req, res) => {
  const user = resolveTargetUser(req, res);
  if (!user) return;
  const result = await runUserReminder(user.id, { label: 'tes', force: true });
  res.json({ ...result, ...getUserReminderState(user.id) });
});

/* API Pengingat Sekali Jalan (One-Off Reminders) */

app.get('/api/one-off-reminders', (req, res) => {
  const user = resolveTargetUser(req, res);
  if (!user) return;
  res.json({
    user: { id: user.id, name: user.name, phone: user.phone },
    reminders: db.listOneOffReminders(user.id),
  });
});

app.post('/api/one-off-reminders', (req, res) => {
  const user = resolveTargetUser(req, res);
  if (!user) return;
  try {
    const whenRaw = typeof req.body?.when === 'string' ? req.body.when.trim() : '';
    const textRaw = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!whenRaw) return res.status(400).json({ error: 'Isi waktu pengingat dulu (misalnya 30m, 2j, atau 16:30).' });
    if (!textRaw) return res.status(400).json({ error: 'Isi pesan pengingat dulu.' });

    const parsed = parseOneOffSchedule(whenRaw, new Date(), user.timezone);
    const reminder = db.createOneOffReminder(user.id, {
      text: textRaw,
      remindAt: parsed.remindAt,
    });
    res.status(201).json({
      reminder,
      label: parsed.label,
      reminders: db.listOneOffReminders(user.id),
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/one-off-reminders/:id', (req, res) => {
  const user = resolveTargetUser(req, res);
  if (!user) return;
  const cancelled = db.cancelOneOffReminderById(user.id, Number(req.params.id));
  if (!cancelled) {
    return res.status(404).json({ error: 'Pengingat sekali jalan tidak ditemukan atau sudah tidak aktif.' });
  }
  res.json({
    cancelled,
    reminders: db.listOneOffReminders(user.id),
  });
});

app.get('/api/backup/download', async (req, res, next) => {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const fileName = `archie-todo-backup-${stamp}.db`;
  const tempPath = path.join(os.tmpdir(), `${fileName}-${process.pid}-${Date.now()}`);
  try {
    await db.createBackupSnapshot(tempPath);
    res.download(tempPath, fileName, async (err) => {
      await fs.rm(tempPath, { force: true }).catch(() => {});
      if (err && !res.headersSent) next(err);
    });
  } catch (err) {
    await fs.rm(tempPath, { force: true }).catch(() => {});
    next(err);
  }
});

app.use(express.static(publicDir, { index: 'index.html' }));

app.use('/api', (req, res) => res.status(404).json({ error: 'Endpoint tidak ada.' }));

app.use((err, req, res, next) => {
  log.error({ err }, 'request gagal');
  if (res.headersSent) return next(err);
  res.status(err.status || 500).json({ error: err.status ? err.message : 'Terjadi kesalahan di server.' });
});

if (!config.password) log.warn('DASHBOARD_PASSWORD kosong: login dashboard ditolak untuk semua orang');
if (db.listActiveUsers().length === 0) {
  log.warn('Tidak ada pengguna aktif di database: bot menolak semua pesan (fail-closed)');
}

applySchedule();
wa.start().catch((err) => log.error({ err }, 'WhatsApp gagal dimulai'));

const server = app.listen(config.port, '0.0.0.0', () => log.info(`dashboard di port ${config.port}`));

function shutdown() {
  log.info('berhenti');
  server.close();
  db.closeDb();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
