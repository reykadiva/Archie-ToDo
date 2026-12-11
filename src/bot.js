import {
  addTasksBatch,
  batchTaskAction,
  cancelOneOffRemindersByNumbers,
  createOneOffReminder,
  deactivateExpiredUser,
  getUserById,
  listOneOffReminders,
  listTasks,
  onUserSubscriptionUpdated,
  resetSession,
  taskByNumber,
  tidySession,
  updateTaskText,
  updateUserReminders,
} from './db.js';
import {
  describeSubscription,
  formatDateTime,
  formatReminderLabel,
  formatRemaining,
  parseOneOffSchedule,
  zoneLabel,
} from './time.js';

const MARK = { pending: '❌', done: '✅' };
const MAX_TEXT = 1000;
export const MAX_INCOMING_TEXT = 2000;
export const MAX_TASK_LINES = 25;
export const SERVICE_GATE_COOLDOWN_MS = 12 * 60 * 60 * 1000;
const MAX_COOLDOWN_ENTRIES = 10_000;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const LIST_PREFIX_RE = /^(?:[-*•‣⁃+\u2013\u2014]|\[\s?\]|\d{1,3}[.)]|\(\d{1,3}\))\s+/;

const serviceGateCooldowns = new Map();

export function resetServiceGateCooldown(userId) {
  const uid = Number(userId);
  if (!uid) return;
  for (const [jid, entry] of serviceGateCooldowns.entries()) {
    if (entry.userId === uid) serviceGateCooldowns.delete(jid);
  }
}

export function pruneServiceGateCooldowns(nowMs = Date.now()) {
  for (const [jid, entry] of serviceGateCooldowns.entries()) {
    if (nowMs - entry.sentAt >= SERVICE_GATE_COOLDOWN_MS) {
      serviceGateCooldowns.delete(jid);
    }
  }
}

onUserSubscriptionUpdated((userId) => resetServiceGateCooldown(userId));

const SHORT_HELP = [
  'Perintah:',
  '`1 ok` / `1 2 3 ok` selesai · `1 batal` batal selesai',
  '`1 edit teks` ubah · `1 hapus` / `1,2 hapus` hapus',
  '`rapihin` arsip yg selesai · `reset` sesi baru · `list` daftar',
  '`ingetin 30m teks` / `jam` pengingat · `paket` masa aktif · `menu` bantuan',
].join('\n');

const FULL_MENU = [
  '*Panduan Perintah Archie ToDo*',
  '',
  '*Pencatatan & Tugas Borongan*',
  '• Kirim teks (1 baris atau banyak baris/daftar belanjaan) atau forward pesan untuk menambah tugas.',
  '• `list` menampilkan daftar tugas sesi aktif.',
  '• `1 ok` atau `1 2 3 ok` atau `1,2,3 oke` menandai satu/banyak tugas selesai.',
  '• `1 batal` atau `1 2 batal` mengembalikan status tugas ke belum selesai.',
  '• `1 edit beli kopi susu` mengubah isi tugas nomor 1.',
  '• `1 hapus` atau `1 2 hapus` menghapus satu/banyak tugas.',
  '• `rapihin` mengarsipkan tugas yang sudah selesai dan menomori ulang sisa tugas pending mulai dari 1.',
  '• `reset` mengarsipkan seluruh sesi saat ini dan memulai sesi baru.',
  '',
  '*Pengingat Sekali Jalan*',
  '• `ingetin 30m angkat jemuran` pengingat 30 menit lagi (`m` menit, `j` jam, misal `2j`, `1j30m`).',
  '• `ingetin 16:30 bayar listrik` atau `ingetin 16.30 bayar listrik` pengingat pada jam itu di zona waktu Anda (otomatis besok jika sudah lewat).',
  '• `ingetin` atau `ingetin list` melihat daftar pengingat sekali jalan yang aktif.',
  '• `ingetin hapus 1` atau `ingetin hapus 1 2` membatalkan pengingat sekali jalan.',
  '',
  '*Pengingat Harian Rutin*',
  '• `jam` melihat status, zona waktu, dan jadwal pengingat harian Anda.',
  '• `jam on` / `jam off` menyalakan atau mematikan pengingat harian.',
  '• `jam 08:00 13:30 20:00` mengatur jam pengingat harian pada zona waktu Anda (format 24 jam HH:MM).',
  '',
  '*Langganan*',
  '• `paket` atau `status` melihat tipe paket, tanggal mulai, tanggal berakhir, dan sisa waktu Anda.',
  '',
  '• `menu` atau `help` menampilkan panduan ini.',
].join('\n');

const line = (t) => `${t.n}. ${MARK[t.status]} ${t.text}`;

function splitTaskLines(raw, maxLines = MAX_TASK_LINES) {
  const all = String(raw || '')
    .split(/\r?\n/)
    .map((l) => l.trim().replace(LIST_PREFIX_RE, '').trim())
    .filter(Boolean)
    .map((l) => l.slice(0, MAX_TEXT));
  const limit = Number.isInteger(maxLines) && maxLines > 0 ? maxLines : MAX_TASK_LINES;
  return {
    lines: all.slice(0, limit),
    totalCount: all.length,
    truncatedCount: Math.max(0, all.length - limit),
  };
}

export function parseTaskLines(raw, { maxLines = MAX_TASK_LINES } = {}) {
  return splitTaskLines(raw, maxLines).lines;
}

export function recap(userId) {
  const tasks = listTasks(userId);
  if (tasks.length === 0) {
    return `*Daftar tugas*\nBelum ada tugas. Kirim pesan apa saja untuk menambahkannya.\n\n${SHORT_HELP}`;
  }
  return `*Daftar tugas*\n${tasks.map(line).join('\n')}\n\n${SHORT_HELP}`;
}

// Nomor tampilan asli dipertahankan walau tugas selesai di sela-selanya.
export function pendingReminder(userId, label) {
  const pending = listTasks(userId).filter((t) => t.status === 'pending');
  if (pending.length === 0) return null;
  const head = `*Pengingat ${label}*\nAda ${pending.length} tugas belum selesai:`;
  return `${head}\n${pending.map(line).join('\n')}\n\nBalas \`nomor ok\` jika sudah selesai, misalnya \`${pending[0].n} ok\`.`;
}

export function formatOneOffDelivery(item) {
  return `*Pengingat Sekali Jalan*\n⏰ ${item.text}`;
}

function formatOneOffList(userId, nowDate = new Date()) {
  const items = listOneOffReminders(userId);
  const tz = getUserById(userId)?.timezone;
  const hint = [
    'Perintah:',
    '• `ingetin 30m angkat jemuran` atau `ingetin 16:30 bayar listrik`',
    '• `ingetin hapus 1` untuk membatalkan',
  ].join('\n');

  if (items.length === 0) {
    return `*Pengingat Sekali Jalan*\nBelum ada pengingat aktif.\n\n${hint}`;
  }
  const rows = items.map(
    (r) => `${r.n}. ⏰ *${r.text}*\n   Jadwal: ${formatReminderLabel(r.remind_at, nowDate, tz)}`,
  );
  return `*Pengingat Sekali Jalan Aktif*\n${rows.join('\n')}\n\n${hint}`;
}

function formatReminderStatus(user) {
  const stateLabel = user.reminder_enabled ? 'Aktif' : 'Mati';
  const timesLabel = user.reminder_times.join(', ');
  return [
    '*Pengaturan Pengingat Harian Anda*',
    `Status: *${stateLabel}*`,
    `Zona waktu: *${zoneLabel(user.timezone)}* (${user.timezone})`,
    `Jadwal (${zoneLabel(user.timezone)}): *${timesLabel}*`,
    '',
    'Perintah pengingat harian:',
    '• `jam on` atau `jam off` untuk menyalakan/mematikan.',
    '• `jam 08:00 13:30 20:00` untuk mengubah jadwal (format HH:MM).',
  ].join('\n');
}

function handleJamCommand(userId, argText) {
  const user = getUserById(userId);
  if (!user) return 'Pengguna tidak ditemukan.';

  const arg = argText.trim();
  if (!arg) {
    return formatReminderStatus(user);
  }

  const lowerArg = arg.toLowerCase();
  if (lowerArg === 'on') {
    const updated = updateUserReminders(userId, { enabled: true, times: user.reminder_times });
    return `Pengingat otomatis dinyalakan.\n\n${formatReminderStatus(updated)}`;
  }

  if (lowerArg === 'off') {
    const updated = updateUserReminders(userId, { enabled: false, times: user.reminder_times });
    return `Pengingat otomatis dimatikan.\n\n${formatReminderStatus(updated)}`;
  }

  const tokens = arg.split(/[\s,]+/).filter(Boolean);
  const invalid = tokens.filter((t) => !TIME_RE.test(t));
  if (tokens.length === 0 || invalid.length > 0) {
    return [
      `Format jam tidak valid: ${invalid.join(', ') || arg}`,
      'Gunakan format 24 jam `HH:MM` (00:00 sampai 23:59), misalnya:',
      '`jam 08:00 13:30 20:00`',
      'Atau gunakan `jam on` / `jam off`.',
    ].join('\n');
  }

  try {
    const updated = updateUserReminders(userId, { enabled: user.reminder_enabled, times: tokens });
    return `Jadwal pengingat diperbarui.\n\n${formatReminderStatus(updated)}`;
  } catch (err) {
    return err.message;
  }
}

function handleIngetinCommand(userId, argText, nowDate = new Date()) {
  const arg = argText.trim();
  if (!arg || arg.toLowerCase() === 'list') {
    return formatOneOffList(userId, nowDate);
  }

  // Batal pengingat: "ingetin hapus 1" atau "ingetin hapus 1 2" / "ingetin hapus 1,2"
  if (/^hapus(?:\s+|$)/i.test(arg)) {
    const rest = arg.slice(5).trim();
    if (!rest || !/^\d{1,4}(?:[\s,]+\d{1,4})*$/.test(rest)) {
      return 'Tulis nomor pengingat yang ingin dibatalkan, misalnya: `ingetin hapus 1` atau `ingetin hapus 1 2`.';
    }
    const nums = rest.split(/[\s,]+/).filter(Boolean).map(Number);
    const { valid, invalid } = cancelOneOffRemindersByNumbers(userId, nums);
    const notes = [];
    if (valid.length > 0) notes.push(`Pengingat nomor ${valid.join(', ')} dibatalkan.`);
    if (invalid.length > 0) {
      notes.push(
        valid.length > 0
          ? `Nomor tidak ditemukan: ${invalid.join(', ')}.`
          : `Pengingat nomor ${invalid.join(', ')} tidak ditemukan.`,
      );
    }
    return `${notes.join(' ')}\n\n${formatOneOffList(userId, nowDate)}`;
  }

  // Pisahkan spesifikasi waktu di awal ("1j 30m ..." atau token tunggal "30m ...", "1j30m ...", "16:30 ...") dan teks pesan.
  let whenSpec = '';
  let reminderText = '';
  const twoPartRel = arg.match(/^(\d{1,3}\s*(?:j|jam|h)\s+\d{1,3}\s*(?:m|mnt|menit))(?:\s+([\s\S]*))?$/i);
  if (twoPartRel) {
    whenSpec = twoPartRel[1];
    reminderText = (twoPartRel[2] || '').trim();
  } else {
    const firstSplit = arg.match(/^(\S+)(?:\s+([\s\S]*))?$/);
    whenSpec = firstSplit ? firstSplit[1] : '';
    reminderText = (firstSplit?.[2] || '').trim();
  }

  let parsed;
  try {
    parsed = parseOneOffSchedule(whenSpec, nowDate, getUserById(userId)?.timezone);
  } catch (err) {
    return [
      err.message,
      '',
      'Contoh penggunaan:',
      '• `ingetin 30m angkat jemuran`',
      '• `ingetin 2j minum obat`',
      '• `ingetin 1j30m cek oven`',
      '• `ingetin 16:30 bayar listrik`',
      '• `ingetin list` atau `ingetin hapus 1`',
    ].join('\n');
  }

  if (!reminderText) {
    return `Tulis pesan yang ingin diingatkan setelah waktu, misalnya: \`ingetin ${whenSpec} angkat jemuran\`.`;
  }

  const cleanMsg = reminderText.replace(/\s+/g, ' ').trim().slice(0, 500);
  createOneOffReminder(userId, { text: cleanMsg, remindAt: parsed.remindAt });
  return [
    '*Pengingat Sekali Jalan Dijadwalkan*',
    `⏰ *${cleanMsg}*`,
    `Jadwal: ${parsed.label}`,
    '',
    'Ketik `ingetin list` untuk melihat daftar pengingat aktif.',
  ].join('\n');
}

function formatBatchResult(action, valid, invalid) {
  if (valid.length === 0) {
    return `Tugas nomor ${invalid.join(', ')} tidak ada.`;
  }
  const listStr = valid.join(', ');
  let mainMsg = '';
  if (action === 'hapus') {
    mainMsg = `Tugas ${listStr} dihapus.`;
  } else if (action === 'batal') {
    mainMsg = `Tugas ${listStr} dikembalikan ke belum selesai.`;
  } else {
    mainMsg = `Tugas ${listStr} selesai.`;
  }
  if (invalid.length > 0) {
    return `${mainMsg} Nomor tidak ditemukan: ${invalid.join(', ')}.`;
  }
  return mainMsg;
}

const TEST_BANNER =
  '*[TES NOTIFIKASI]* Pesan ini hanya uji coba dari admin. Masa aktif dan status langganan Anda tidak berubah.';

const STATUS_TEXT = {
  permanent: 'Permanen',
  active: 'Aktif',
  trial: 'Trial aktif',
  h2: 'Aktif, segera berakhir (H-2)',
  off: 'Dinonaktifkan',
  expired: 'Masa aktif habis',
};

function planLabel(info) {
  if (info.permanent) return 'Permanen';
  if (info.type === 'monthly') {
    return info.months ? `Bulanan (${info.months} bulan, ${info.days} hari)` : 'Bulanan';
  }
  return info.days ? `Custom atau Trial (${info.days} hari)` : 'Custom atau Trial';
}

const whenText = (iso, tz) => (iso ? formatDateTime(iso, tz) : '-');

export function formatSubscriptionStatus(user, nowDate = new Date()) {
  const info = describeSubscription(user, nowDate);
  const tz = user.timezone;
  const lines = [
    '*Paket Langganan Anda*',
    `Paket: ${planLabel(info)}`,
    `Mulai: ${whenText(info.subscribed_at, tz)}`,
  ];
  if (info.permanent) {
    lines.push('Berakhir: tanpa batas waktu', 'Sisa waktu: tidak terbatas');
  } else {
    lines.push(
      `Berakhir: ${whenText(info.expires_at, tz)}`,
      `Sisa waktu: ${info.expired ? 'habis' : formatRemaining(info.remaining_ms)}`,
    );
  }
  lines.push(`Status: ${STATUS_TEXT[info.status]}`);
  if (info.status === 'h2' || info.status === 'expired') lines.push('', 'Hubungi admin untuk perpanjangan.');
  return lines.join('\n');
}

// Pesan H-2: sisa waktu lebih dulu, lalu tanggal berakhir pada zona waktu pengguna.
export function buildRenewalNotice(user, nowDate = new Date(), { test = false } = {}) {
  const info = describeSubscription(user, nowDate);
  const remaining = Math.max(0, info.remaining_ms ?? 0);
  const lines = test ? [TEST_BANNER, ''] : [];
  lines.push(
    '*Pemberitahuan Perpanjangan Layanan*',
    `Halo ${user.name}, masa aktif layanan Archie ToDo Anda hampir habis.`,
    `Sisa waktu: ${formatRemaining(remaining)}`,
    `Berakhir: ${whenText(info.expires_at, user.timezone)}`,
    '',
    'Hubungi admin untuk memperpanjang sebelum masa aktif habis. Setelah habis, bot berhenti mencatat tugas dan mengirim pengingat sampai layanan diperpanjang.',
  );
  return lines.join('\n');
}

export function buildExpiredNotice(user, { test = false } = {}) {
  const lines = test ? [TEST_BANNER, ''] : [];
  lines.push(
    '*Layanan Dinonaktifkan*',
    `Halo ${user.name}, layanan Archie ToDo Anda telah dinonaktifkan karena masa aktif berakhir.`,
    `Berakhir: ${whenText(user.expires_at, user.timezone)}`,
    '',
    'Hubungi admin untuk perpanjangan. Data tugas Anda tetap tersimpan dan layanan aktif kembali otomatis setelah diperpanjang.',
  );
  return lines.join('\n');
}

export function buildServiceOffReply(info, tz) {
  if (info.expired) {
    return [
      `Layanan bot sedang nonaktif karena masa aktif telah habis pada ${whenText(info.expires_at, tz)}.`,
      '',
      'Hubungi admin untuk perpanjangan agar layanan aktif kembali. Data tugas Anda tetap tersimpan.',
    ].join('\n');
  }
  return [
    `Layanan bot sedang dinonaktifkan oleh admin. Masa aktif Anda sampai ${whenText(info.expires_at, tz)}.`,
    '',
    'Hubungi admin untuk mengaktifkannya kembali.',
  ].join('\n');
}

// Dicek pada setiap pesan. Pengguna berlangganan yang sudah lewat expires_at dinonaktifkan di sini jika scheduler belum sempat.
// Balasan status dibatasi maksimal 1x setiap 12 jam per JID agar pengguna spam tidak memicu balasan berulang.
function serviceGate(userId, nowDate, jid = null) {
  const user = getUserById(userId);
  if (!user) return { blocked: true, reply: null };
  const info = describeSubscription(user, nowDate);
  if (info.permanent) return user.is_active ? { blocked: false } : { blocked: true, reply: null };

  const shouldBlock = info.expired || !user.is_active;
  if (!shouldBlock) return { blocked: false };

  const nowMs = nowDate.getTime();
  const gateKey = jid || user.chat_jid || `${user.phone}@s.whatsapp.net`;
  const existing = serviceGateCooldowns.get(gateKey);
  if (existing && nowMs - existing.sentAt < SERVICE_GATE_COOLDOWN_MS) {
    return { blocked: true, reply: null };
  }

  if (info.expired && user.is_active) deactivateExpiredUser(user.id);

  if (serviceGateCooldowns.size >= MAX_COOLDOWN_ENTRIES) {
    pruneServiceGateCooldowns(nowMs);
    if (serviceGateCooldowns.size >= MAX_COOLDOWN_ENTRIES) {
      serviceGateCooldowns.delete(serviceGateCooldowns.keys().next().value);
    }
  }
  serviceGateCooldowns.set(gateKey, { userId: user.id, sentAt: nowMs });
  return { blocked: true, reply: buildServiceOffReply(info, user.timezone) };
}

export function handleText(userId, raw, { nowDate = new Date(), jid = null } = {}) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return null;

  const gate = serviceGate(userId, nowDate, jid);
  if (gate.blocked) return gate.reply;

  if (text.length > MAX_INCOMING_TEXT) {
    return `Pesan terlalu panjang (${text.length} karakter, maksimal ${MAX_INCOMING_TEXT} karakter). Persingkat atau bagi pesan Anda.`;
  }
  const isSingleLine = !/[\r\n]/.test(text);
  const lower = text.toLowerCase();

  if (isSingleLine) {
    if (lower === 'menu' || lower === 'help') return FULL_MENU;
    if (lower === 'list') return recap(userId);

    if (lower === 'paket' || lower === 'status') {
      return formatSubscriptionStatus(getUserById(userId), nowDate);
    }

    if (lower === 'rapihin') {
      const result = tidySession(userId);
      if (!result.tidied) {
        return `Belum ada tugas selesai yang perlu dirapikan.\n\n${recap(userId)}`;
      }
      const note = `Sesi dirapikan: ${result.doneCount} tugas selesai diarsipkan ke riwayat, ${result.movedCount} tugas belum selesai dipindah ke sesi baru.`;
      return `${note}\n\n${recap(userId)}`;
    }

    if (lower === 'reset') {
      const result = resetSession(userId);
      const note = result.archived
        ? `Sesi lama (${result.count} tugas) diarsipkan. Sesi baru dimulai.`
        : 'Sesi ini masih kosong, jadi tidak ada yang diarsipkan.';
      return `${note}\n\n${recap(userId)}`;
    }

    // Perintah pengingat harian: "jam", "jam on", "jam off", atau "jam 08:00 13:30 20:00"
    if (lower === 'jam' || /^jam[ \t]+/i.test(text)) {
      return handleJamCommand(userId, text.slice(3));
    }

    // Perintah pengingat sekali jalan: "ingetin", "ingetin list", "ingetin hapus ...", "ingetin 30m ..."
    if (lower === 'ingetin' || /^ingetin[ \t]+/i.test(text)) {
      return handleIngetinCommand(userId, text.slice(7), nowDate);
    }

    // Perintah edit satu tugas: "<nomor> edit <teks baru>"
    const editMatch = text.match(/^(\d{1,4})[ \t]+edit(?:[ \t]+(.+))?$/i);
    if (editMatch) {
      const n = Number(editMatch[1]);
      const newText = (editMatch[2] || '').trim();
      if (!newText) {
        return `Tulis teks baru setelah perintah edit, misalnya: \`${n} edit beli kopi susu\`.`;
      }
      const task = taskByNumber(userId, n);
      if (!task) return `Tugas nomor ${n} tidak ada.\n\n${recap(userId)}`;
      updateTaskText(userId, task.id, newText.slice(0, MAX_TEXT));
      return `Tugas ${n} diubah.\n\n${recap(userId)}`;
    }

    // Perintah tunggal atau borongan: "1 ok", "1 2 3 ok", "1,2,3 oke", "1 2 hapus", "1 2 batal"
    const bulkMatch = lower.match(/^(\d{1,4}(?:[ \t,]+\d{1,4})*)[ \t]*(ok|oke|batal|hapus)$/);
    if (bulkMatch) {
      const nums = bulkMatch[1].split(/[ \t,]+/).filter(Boolean).map(Number);
      const action = bulkMatch[2];
      const { valid, invalid } = batchTaskAction(userId, nums, action);
      return `${formatBatchResult(action, valid, invalid)}\n\n${recap(userId)}`;
    }
  }

  // Pesan biasa atau pesan multi-baris (daftar belanjaan / pesan forward): pecah per baris tidak kosong (maksimal 25 baris).
  const { lines, truncatedCount } = splitTaskLines(text, MAX_TASK_LINES);
  if (lines.length === 0) return null;

  addTasksBatch(userId, lines, 'whatsapp');
  let prefix = '';
  if (truncatedCount > 0) {
    prefix = `${lines.length} tugas ditambahkan (dibatasi maksimal ${MAX_TASK_LINES} baris per pesan; ${truncatedCount} baris sisanya diabaikan).\n\n`;
  } else if (lines.length > 1) {
    prefix = `${lines.length} tugas ditambahkan.\n\n`;
  }
  return `${prefix}${recap(userId)}`;
}
