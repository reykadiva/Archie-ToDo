// Semua waktu disimpan sebagai ISO 8601 dengan offset zona pengguna, sehingga urutan waktu tetap
// bisa dibandingkan lewat Date.parse. Tampilan dan input jam selalu memakai zona masing-masing pengguna.
export const DEFAULT_TZ = 'Asia/Jakarta';

const pad2 = (n) => String(n).padStart(2, '0');
const partsFormatters = new Map();
const dayFormatters = new Map();

function partsFormatter(tz) {
  let fmt = partsFormatters.get(tz);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    partsFormatters.set(tz, fmt);
  }
  return fmt;
}

function dayFormatter(tz) {
  let fmt = dayFormatters.get(tz);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('id-ID', {
      timeZone: tz,
      weekday: 'long',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    dayFormatters.set(tz, fmt);
  }
  return fmt;
}

export function isValidTimeZone(tz) {
  if (typeof tz !== 'string' || !tz.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function zonedParts(date = new Date(), tz = DEFAULT_TZ) {
  const map = Object.fromEntries(partsFormatter(tz).formatToParts(date).map((p) => [p.type, p.value]));
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(map.hour),
    minute: Number(map.minute),
    second: Number(map.second),
    ymd: `${map.year}-${map.month}-${map.day}`,
    hhmm: `${map.hour}:${map.minute}`,
    stamp: `${map.year}${map.month}${map.day}-${map.hour}${map.minute}`,
  };
}

function zoneOffsetMs(date, tz) {
  const p = zonedParts(date, tz);
  const wallMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return wallMs - Math.floor(date.getTime() / 1000) * 1000;
}

function formatOffset(offsetMs) {
  const sign = offsetMs < 0 ? '-' : '+';
  const abs = Math.abs(offsetMs);
  return `${sign}${pad2(Math.floor(abs / 3_600_000))}:${pad2(Math.floor((abs % 3_600_000) / 60_000))}`;
}

// Label pendek zona untuk tampilan WhatsApp/dashboard. Zona Indonesia dan tetangga memakai singkatan
// yang dikenal pengguna; zona lain memakai offset aktual agar tetap benar saat daylight saving.
const ZONE_LABELS = {
  'Asia/Jakarta': 'WIB',
  'Asia/Pontianak': 'WIB',
  'Asia/Makassar': 'WITA',
  'Asia/Jayapura': 'WIT',
  'Asia/Singapore': 'SGT',
  'Asia/Kuala_Lumpur': 'MYT',
};

export function zoneLabel(tz = DEFAULT_TZ) {
  if (ZONE_LABELS[tz]) return ZONE_LABELS[tz];
  try {
    const offset = zoneOffsetMs(new Date(), tz);
    const sign = offset < 0 ? '-' : '+';
    const abs = Math.abs(offset);
    const hours = Math.floor(abs / 3_600_000);
    const minutes = Math.floor((abs % 3_600_000) / 60_000);
    return minutes ? `UTC${sign}${hours}:${pad2(minutes)}` : `UTC${sign}${hours}`;
  } catch {
    return tz;
  }
}

// Konversi komponen kalender lokal zona ke Date & ISO dengan offset zona tersebut.
export function zonedWallToIso({ year, month, day, hour, minute }, tz = DEFAULT_TZ) {
  const wallMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let offset = zoneOffsetMs(new Date(wallMs), tz);
  let ms = wallMs - offset;
  // Satu koreksi ulang menangani pergeseran DST di antara perkiraan awal dan waktu sebenarnya.
  const resolved = zoneOffsetMs(new Date(ms), tz);
  if (resolved !== offset) {
    offset = resolved;
    ms = wallMs - offset;
  }
  const date = new Date(ms);
  const p = zonedParts(date, tz);
  return { date, iso: `${p.ymd}T${pad2(p.hour)}:${pad2(p.minute)}:00${formatOffset(zoneOffsetMs(date, tz))}` };
}

export function toZonedMinuteIso(date = new Date(), tz = DEFAULT_TZ) {
  const p = zonedParts(date, tz);
  return `${p.ymd}T${pad2(p.hour)}:${pad2(p.minute)}:00${formatOffset(zoneOffsetMs(date, tz))}`;
}

// Presisi detik, dipakai untuk menyimpan waktu langganan agar urutan teks sama dengan urutan waktu.
export function toZonedIso(date = new Date(), tz = DEFAULT_TZ) {
  const p = zonedParts(date, tz);
  return `${p.ymd}T${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}${formatOffset(zoneOffsetMs(date, tz))}`;
}

export function formatReminderLabel(isoOrDate, nowDate = new Date(), tz = DEFAULT_TZ) {
  const target = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  const tp = zonedParts(target, tz);
  const np = zonedParts(nowDate, tz);
  const tomorrowParts = zonedParts(new Date(nowDate.getTime() + 24 * 60 * 60 * 1000), tz);
  const dayDate = dayFormatter(tz).format(target);
  const suffix = zoneLabel(tz);

  if (tp.ymd === np.ymd) {
    return `hari ini (${dayDate}) pukul ${tp.hhmm} ${suffix}`;
  }
  if (tp.ymd === tomorrowParts.ymd) {
    return `besok (${dayDate}) pukul ${tp.hhmm} ${suffix}`;
  }
  return `${dayDate} pukul ${tp.hhmm} ${suffix}`;
}

// Mendukung durasi relatif (30m, 2j, 1j30m), jam lokal (16:30 / 16.30), atau tanggal+jam (YYYY-MM-DD HH:MM).
export function parseOneOffSchedule(rawSpec, nowDate = new Date(), tz = DEFAULT_TZ) {
  const spec = String(rawSpec || '').trim();
  const zone = zoneLabel(tz);
  if (!spec) {
    throw new Error('Waktu pengingat wajib diisi.');
  }

  // 1. Durasi relatif: 30m, 2j, 1j30m, 1j 30m, 45menit, 2jam
  const relHoursMatch = spec.match(/^(\d{1,3})\s*(?:j|jam|h)(?:\s*(\d{1,3})\s*(?:m|mnt|menit))?$/i);
  const relMinsOnlyMatch = !relHoursMatch && spec.match(/^(\d{1,4})\s*(?:m|mnt|menit)$/i);

  if (relHoursMatch || relMinsOnlyMatch) {
    const hours = relHoursMatch ? Number(relHoursMatch[1]) : 0;
    const mins = relHoursMatch ? Number(relHoursMatch[2] || 0) : Number(relMinsOnlyMatch[1]);
    if (relHoursMatch && relHoursMatch[2] !== undefined && mins >= 60) {
      throw new Error('Menit pada kombinasi jam+menit harus antara 0 sampai 59 (misalnya 1j30m).');
    }
    const totalMinutes = hours * 60 + mins;
    if (totalMinutes < 1) {
      throw new Error('Durasi pengingat minimal 1 menit.');
    }
    if (totalMinutes > 43200) {
      throw new Error('Durasi pengingat maksimal 30 hari.');
    }
    const targetDate = new Date(nowDate.getTime() + totalMinutes * 60 * 1000);
    const tp = zonedParts(targetDate, tz);
    const { iso, date } = zonedWallToIso(tp, tz);
    return {
      remindAt: iso,
      date,
      mode: 'relative',
      isTomorrow: tp.ymd !== zonedParts(nowDate, tz).ymd,
      label: formatReminderLabel(date, nowDate, tz),
    };
  }

  // 2. Tanggal & jam eksplisit: YYYY-MM-DD HH:MM atau YYYY-MM-DDTHH:MM (nilai input dashboard)
  const fullMatch = spec.match(/^(\d{4})-(\d{2})-(\d{2})[T\s](\d{1,2})[:.](\d{2})$/);
  if (fullMatch) {
    const year = Number(fullMatch[1]);
    const month = Number(fullMatch[2]);
    const day = Number(fullMatch[3]);
    const hour = Number(fullMatch[4]);
    const minute = Number(fullMatch[5]);
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) {
      throw new Error('Tanggal atau jam tidak valid.');
    }
    const { iso, date } = zonedWallToIso({ year, month, day, hour, minute }, tz);
    if (iso <= toZonedMinuteIso(nowDate, tz)) {
      throw new Error('Waktu pengingat harus berada di masa depan.');
    }
    return {
      remindAt: iso,
      date,
      mode: 'datetime',
      isTomorrow: false,
      label: formatReminderLabel(date, nowDate, tz),
    };
  }

  // 3. Jam lokal: 16:30 atau 16.30 (otomatis besok jika sudah lewat/sama dengan menit ini)
  const clockLookalike = spec.match(/^(\d{1,2})[:.](\d{1,2})$/);
  if (clockLookalike) {
    const hour = Number(clockLookalike[1]);
    const minute = Number(clockLookalike[2]);
    if (clockLookalike[2].length !== 2 || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
      throw new Error('Format jam tidak valid. Gunakan format 24 jam HH:MM (00:00 sampai 23:59), misalnya 16:30.');
    }
    const np = zonedParts(nowDate, tz);
    const nowTotal = np.hour * 60 + np.minute;
    const reqTotal = hour * 60 + minute;
    const addDay = reqTotal <= nowTotal ? 1 : 0;
    const { iso, date } = zonedWallToIso(
      {
        year: np.year,
        month: np.month,
        day: np.day + addDay,
        hour,
        minute,
      },
      tz,
    );
    return {
      remindAt: iso,
      date,
      mode: 'clock',
      isTomorrow: addDay === 1,
      label: formatReminderLabel(date, nowDate, tz),
    };
  }

  throw new Error(
    `Format waktu tidak dikenali. Gunakan durasi seperti 30m, 2j, 1j30m, atau jam ${zone} seperti 16:30 / 16.30.`,
  );
}

/* Langganan */

export const DAY_MS = 24 * 60 * 60 * 1000;
export const MONTH_DAYS = 30;
export const RENEWAL_NOTICE_MS = 48 * 60 * 60 * 1000;

// Menerima "YYYY-MM-DD HH:MM" atau "YYYY-MM-DDTHH:MM" (nilai input datetime-local) sebagai waktu lokal zona.
export function parseCustomExpiry(rawSpec, nowDate = new Date(), tz = DEFAULT_TZ) {
  const invalid = `Tanggal berakhir tidak valid. Gunakan tanggal dan jam ${zoneLabel(tz)}, misalnya 2026-12-31 23:59.`;
  const m = String(rawSpec || '')
    .trim()
    .match(/^(\d{4})-(\d{2})-(\d{2})[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) throw new Error(invalid);
  const [year, month, day, hour, minute] = m.slice(1, 6).map(Number);
  const second = Number(m[6] || 0);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    throw new Error(invalid);
  }
  const wallMs = Date.UTC(year, month - 1, day, hour, minute, second, 0);
  let offset = zoneOffsetMs(new Date(wallMs), tz);
  let ms = wallMs - offset;
  const resolved = zoneOffsetMs(new Date(ms), tz);
  if (resolved !== offset) {
    offset = resolved;
    ms = wallMs - offset;
  }
  const date = new Date(ms);
  const p = zonedParts(date, tz);
  // Tanggal yang tidak ada di kalender (31 Februari) bergeser ke bulan lain, jadi ditolak di sini.
  if (p.year !== year || p.month !== month || p.day !== day || p.hour !== hour || p.minute !== minute) {
    throw new Error(invalid);
  }
  if (date.getTime() <= nowDate.getTime()) throw new Error('Waktu berakhir harus berada di masa depan.');
  return { date, iso: toZonedIso(date, tz) };
}

export function formatRemaining(ms) {
  const totalMinutes = Math.floor(Math.max(0, ms) / 60_000);
  if (totalMinutes < 1) return 'kurang dari 1 menit';
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  const parts = [];
  if (days) parts.push(`${days} hari`);
  if (hours) parts.push(`${hours} jam`);
  if (minutes) parts.push(`${minutes} menit`);
  return parts.join(' ');
}

export function formatDateTime(isoOrDate, tz = DEFAULT_TZ) {
  const target = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  return `${dayFormatter(tz).format(target)} pukul ${zonedParts(target, tz).hhmm} ${zoneLabel(tz)}`;
}

const STATUS_LABELS = {
  permanent: 'Permanen',
  active: 'Aktif',
  trial: 'Trial',
  h2: 'H-2',
  off: 'Off',
  expired: 'Expired',
};

// Status murni dari waktu dan flag is_active. Paket tanpa expires_at diperlakukan permanen agar tidak terkunci.
export function describeSubscription(user, nowDate = new Date()) {
  const type = user.subscription_type || 'permanent';
  const expiresAt = user.expires_at || null;
  const permanent = type === 'permanent' || !expiresAt;
  const info = {
    type,
    permanent,
    months: user.subscription_months ?? null,
    days: user.subscription_days ?? null,
    subscribed_at: user.subscribed_at || null,
    expires_at: permanent ? null : expiresAt,
    renewal_notified_at: user.renewal_notified_at || null,
    expired_notified_at: user.expired_notified_at || null,
    expired: false,
    remaining_ms: null,
  };

  let status;
  if (permanent) {
    status = user.is_active ? 'permanent' : 'off';
  } else {
    const remaining = Date.parse(expiresAt) - nowDate.getTime();
    info.remaining_ms = remaining;
    // Tanggal rusak (NaN) dianggap habis supaya fail-closed.
    info.expired = !(remaining > 0);
    if (info.expired) status = 'expired';
    else if (!user.is_active) status = 'off';
    else if (remaining <= RENEWAL_NOTICE_MS) status = 'h2';
    else status = type === 'custom' ? 'trial' : 'active';
  }
  return { ...info, status, label: STATUS_LABELS[status] };
}

export function serviceAvailable(user, nowDate = new Date()) {
  return Boolean(user.is_active) && !describeSubscription(user, nowDate).expired;
}
