const DEFAULT_TZ = 'Asia/Jakarta';
const ZONE_SHORT = {
  'Asia/Jakarta': 'WIB',
  'Asia/Pontianak': 'WIB',
  'Asia/Makassar': 'WITA',
  'Asia/Jayapura': 'WIT',
  'Asia/Singapore': 'SGT',
  'Asia/Kuala_Lumpur': 'MYT',
};
const dateFmtCache = new Map();
const zonedIsoFmtCache = new Map();
const $ = (selector) => document.querySelector(selector);

// Zona aktif = zona pengguna yang sedang dipilih di dashboard.
function currentTimezone() {
  return selectedUser()?.timezone || DEFAULT_TZ;
}

function zoneLabel(tz = DEFAULT_TZ) {
  if (ZONE_SHORT[tz]) return ZONE_SHORT[tz];
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' }).formatToParts(new Date());
    return (parts.find((p) => p.type === 'timeZoneName')?.value || tz).replace(/^GMT/, 'UTC');
  } catch {
    return tz;
  }
}

function zonedParts(date, tz = DEFAULT_TZ) {
  if (!dateFmtCache.has(tz)) {
    dateFmtCache.set(
      tz,
      new Intl.DateTimeFormat('en-GB', {
        timeZone: tz,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }),
    );
  }
  const map = Object.fromEntries(dateFmtCache.get(tz).formatToParts(date).map((p) => [p.type, p.value]));
  return { hour: Number(map.hour), minute: Number(map.minute) };
}

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (value === true) el.setAttribute(key, '');
    else el.setAttribute(key, value);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) {
    location.href = '/login';
    throw new Error('Sesi login berakhir');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Permintaan gagal (${res.status})`);
  return data;
}

const dateFmt = new Intl.DateTimeFormat('id-ID', {
  timeZone: DEFAULT_TZ,
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
function dateTimeFormatter(tz = DEFAULT_TZ) {
  if (tz === DEFAULT_TZ) return dateFmt;
  const key = `dt:${tz}`;
  if (!dateFmtCache.has(key)) {
    dateFmtCache.set(
      key,
      new Intl.DateTimeFormat('id-ID', {
        timeZone: tz,
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }),
    );
  }
  return dateFmtCache.get(key);
}

const fmtDate = (iso, tz = currentTimezone()) =>
  `${dateTimeFormatter(tz).format(new Date(iso)).replace(/\./g, ':').replace(':', '.')} ${zoneLabel(tz)}`;

function toast(message, tone = 'info') {
  const el = h('div', { class: 'toast', 'data-tone': tone }, message);
  $('#toasts').append(el);
  setTimeout(() => el.remove(), tone === 'bad' ? 7000 : 4000);
}

const dialog = $('#confirm');
function confirmDialog({ title, body, confirmLabel, tone = 'danger' }) {
  $('#confirm-title').textContent = title;
  $('#confirm-body').textContent = body;
  const okBtn = $('#confirm-ok');
  okBtn.textContent = confirmLabel;
  okBtn.className = tone === 'primary' ? 'btn btn-primary' : 'btn btn-danger';
  return new Promise((resolve) => {
    let answer = false;
    const ok = () => {
      answer = true;
      dialog.close();
    };
    const cancel = () => dialog.close();
    const backdrop = (e) => {
      if (e.target === dialog) dialog.close();
    };
    dialog.addEventListener(
      'close',
      () => {
        okBtn.removeEventListener('click', ok);
        $('#confirm-cancel').removeEventListener('click', cancel);
        dialog.removeEventListener('click', backdrop);
        resolve(answer);
      },
      { once: true },
    );
    okBtn.addEventListener('click', ok);
    $('#confirm-cancel').addEventListener('click', cancel);
    dialog.addEventListener('click', backdrop);
    dialog.showModal();
    $('#confirm-cancel').focus();
  });
}

/* Waktu server dan helper langganan */

let serverOffsetMs = 0;

function serverNowMs() {
  return Date.now() + serverOffsetMs;
}

function syncServerClock(payload) {
  if (!payload?.server_now) return;
  const parsed = Date.parse(payload.server_now);
  if (Number.isFinite(parsed)) serverOffsetMs = parsed - Date.now();
}

function subDateFormatter(tz = DEFAULT_TZ) {
  const key = `sub:${tz}`;
  if (!dateFmtCache.has(key)) {
    dateFmtCache.set(
      key,
      new Intl.DateTimeFormat('id-ID', {
        timeZone: tz,
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }),
    );
  }
  return dateFmtCache.get(key);
}

function zonedIsoFormatter(tz = DEFAULT_TZ) {
  if (!zonedIsoFmtCache.has(tz)) {
    zonedIsoFmtCache.set(
      tz,
      new Intl.DateTimeFormat('sv-SE', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }),
    );
  }
  return zonedIsoFmtCache.get(tz);
}

function formatSubDate(iso, tz = currentTimezone()) {
  if (!iso) return '-';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '-';
  return `${subDateFormatter(tz).format(new Date(ms))} ${zoneLabel(tz)}`;
}

function toZonedDatetimeLocal(iso, tz = currentTimezone()) {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  return zonedIsoFormatter(tz).format(new Date(ms)).replace(' ', 'T');
}

function formatCountdown(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return 'Sudah habis';
  const totalSeconds = Math.floor(ms / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const p = (n) => String(n).padStart(2, '0');
  return days > 0 ? `${days} hari ${p(hours)}j ${p(minutes)}m ${p(seconds)}d` : `${p(hours)}j ${p(minutes)}m ${p(seconds)}d`;
}

function planTypeLabel(sub) {
  if (!sub || sub.permanent) return 'Permanen';
  if (sub.type === 'monthly') return `Bulanan (${sub.months || 1} bulan)`;
  if (sub.days) return `Custom / Trial (${sub.days} hari)`;
  return 'Custom (Tanggal sesuai zona)';
}

function tickCountdowns() {
  const nodes = document.querySelectorAll('.sub-countdown[data-expires]');
  if (nodes.length === 0) return;
  const now = serverNowMs();
  let crossedExpiry = false;
  for (const el of nodes) {
    const expiresMs = Number(el.dataset.expires);
    const remaining = expiresMs - now;
    el.textContent = formatCountdown(remaining);
    if (remaining <= 0 && el.dataset.wasActive === '1' && !el.dataset.expiredFired) {
      el.dataset.expiredFired = '1';
      crossedExpiry = true;
    }
  }
  if (crossedExpiry) refreshUsers();
}

function createPlanPicker(prefix, initialUser = null, onChange = null) {
  const radioName = `${prefix}-plan-type`;
  const monthsInput = h('input', {
    class: 'field',
    id: `${prefix}-plan-months`,
    type: 'number',
    min: '1',
    max: '60',
    step: '1',
  });
  const daysInput = h('input', {
    class: 'field',
    id: `${prefix}-plan-days`,
    type: 'number',
    min: '1',
    max: '3650',
    step: '1',
    placeholder: 'Contoh: 7',
  });
  const expiryInput = h('input', {
    class: 'field',
    id: `${prefix}-plan-expiry`,
    type: 'datetime-local',
  });

  const radios = {
    monthly: h('input', { type: 'radio', name: radioName, value: 'monthly' }),
    custom: h('input', { type: 'radio', name: radioName, value: 'custom' }),
    permanent: h('input', { type: 'radio', name: radioName, value: 'permanent' }),
  };

  const monthlyPanel = h(
    'div',
    { class: 'plan-panel' },
    h('label', { class: 'label', for: `${prefix}-plan-months` }, 'Durasi bulanan (1 bulan = 30 hari)'),
    monthsInput,
    h('p', { class: 'hint' }, 'Layanan berakhir tepat saat memasuki hari ke-31 per bulan.'),
  );

  const quickButtons = [3, 7, 10].map((d) =>
    h(
      'button',
      {
        class: 'btn',
        type: 'button',
        onclick: () => {
          daysInput.value = String(d);
          expiryInput.value = '';
          onChange?.();
        },
      },
      d === 3 ? '3 hari (Trial)' : `${d} hari`,
    ),
  );

  const customPanel = h(
    'div',
    { class: 'plan-panel' },
    h('div', { class: 'quick-row' }, ...quickButtons),
    h(
      'div',
      { class: 'plan-fields' },
      h(
        'div',
        {},
        h('label', { class: 'label', for: `${prefix}-plan-days` }, 'Durasi hari'),
        daysInput,
      ),
      h(
        'div',
        {},
        h('label', { class: 'label', for: `${prefix}-plan-expiry` }, 'Atau tanggal berakhir'),
        expiryInput,
      ),
    ),
    h('p', { class: 'hint' }, 'Isi jumlah hari atau pilih tanggal & jam berakhir pada zona waktu pengguna.'),
  );

  const permanentPanel = h(
    'div',
    { class: 'plan-panel' },
    h('p', { class: 'hint' }, 'Pengguna permanen aktif tanpa batas waktu berakhir dan tanpa notifikasi otomatis.'),
  );

  const panels = { monthly: monthlyPanel, custom: customPanel, permanent: permanentPanel };

  function syncVisibility() {
    const mode = Object.keys(radios).find((k) => radios[k].checked) || 'monthly';
    for (const [k, panel] of Object.entries(panels)) {
      panel.hidden = k !== mode;
    }
  }

  for (const r of Object.values(radios)) {
    r.addEventListener('change', () => {
      syncVisibility();
      onChange?.();
    });
  }
  monthsInput.addEventListener('input', () => onChange?.());
  daysInput.addEventListener('input', () => {
    if (daysInput.value.trim()) expiryInput.value = '';
    onChange?.();
  });
  expiryInput.addEventListener('input', () => {
    if (expiryInput.value.trim()) daysInput.value = '';
    onChange?.();
  });

  function reset(userLike = null) {
    const sub = userLike?.subscription || { type: 'monthly', months: 1 };
    const mode = sub.type === 'custom' || sub.type === 'permanent' ? sub.type : 'monthly';
    for (const [k, r] of Object.entries(radios)) r.checked = k === mode;
    monthsInput.value = String(sub.months || 1);
    if (sub.type === 'custom') {
      if (sub.days) {
        daysInput.value = String(sub.days);
        expiryInput.value = '';
      } else {
        daysInput.value = '';
        expiryInput.value = toZonedDatetimeLocal(sub.expires_at, initialUser?.timezone);
      }
    } else {
      daysInput.value = '7';
      expiryInput.value = '';
    }
    syncVisibility();
  }

  function getPlan() {
    const mode = Object.keys(radios).find((k) => radios[k].checked) || 'monthly';
    if (mode === 'permanent') return { type: 'permanent' };
    if (mode === 'monthly') {
      const months = Number(monthsInput.value);
      if (!Number.isInteger(months) || months < 1 || months > 60) {
        throw new Error('Jumlah bulan harus angka bulat 1 sampai 60.');
      }
      return { type: 'monthly', months };
    }
    const rawExpiry = expiryInput.value.trim();
    if (rawExpiry) return { type: 'custom', expiresAt: rawExpiry };
    const days = Number(daysInput.value);
    if (!Number.isInteger(days) || days < 1 || days > 3650) {
      throw new Error('Isi jumlah hari (1-3650) atau pilih tanggal berakhir sesuai zona waktu pengguna.');
    }
    return { type: 'custom', days };
  }

  reset(initialUser);

  const el = h(
    'fieldset',
    { class: 'plan-picker' },
    h('legend', { class: 'label' }, 'Paket langganan'),
    h(
      'div',
      { class: 'plan-options' },
      h('label', { class: 'plan-option' }, radios.monthly, 'Bulanan'),
      h('label', { class: 'plan-option' }, radios.custom, 'Custom / Trial'),
      h('label', { class: 'plan-option' }, radios.permanent, 'Permanen'),
    ),
    monthlyPanel,
    customPanel,
    permanentPanel,
  );

  return { el, getPlan, reset };
}

const editDialog = $('#edit-user-dialog');
function openEditUserDialog(user) {
  $('#edit-user-phone').textContent = `Nomor: +${user.phone}`;
  const input = $('#edit-user-name');
  const tzSelect = $('#edit-user-timezone');
  const errEl = $('#edit-user-error');
  const saveBtn = $('#edit-user-save');
  const planMount = $('#edit-user-plan-mount');
  input.value = user.name;
  tzSelect.value = user.timezone || DEFAULT_TZ;
  errEl.textContent = '';

  let planDirty = false;
  const picker = createPlanPicker('edit', user, () => {
    planDirty = true;
  });
  planMount.replaceChildren(picker.el);

  return new Promise((resolve) => {
    const cancel = () => editDialog.close();
    const backdrop = (e) => {
      if (e.target === editDialog) editDialog.close();
    };
    const submit = async (e) => {
      e.preventDefault();
      errEl.textContent = '';
      const name = input.value.trim();
      if (!name) {
        errEl.textContent = 'Nama pengguna tidak boleh kosong.';
        input.focus();
        return;
      }
      const body = { name };
      if (tzSelect.value && tzSelect.value !== (user.timezone || DEFAULT_TZ)) {
        body.timezone = tzSelect.value;
      }
      if (planDirty) {
        try {
          body.plan = picker.getPlan();
        } catch (err) {
          errEl.textContent = err.message;
          return;
        }
      }
      saveBtn.disabled = true;
      try {
        const data = await api(`/api/users/${user.id}`, { method: 'PATCH', body });
        editDialog.close();
        resolve(data);
      } catch (err) {
        errEl.textContent = err.message;
      } finally {
        saveBtn.disabled = false;
      }
    };

    editDialog.addEventListener(
      'close',
      () => {
        $('#edit-user-form').removeEventListener('submit', submit);
        $('#edit-user-cancel').removeEventListener('click', cancel);
        editDialog.removeEventListener('click', backdrop);
        resolve(null);
      },
      { once: true },
    );
    $('#edit-user-form').addEventListener('submit', submit);
    $('#edit-user-cancel').addEventListener('click', cancel);
    editDialog.addEventListener('click', backdrop);
    editDialog.showModal();
    input.select();
  });
}

// Render ulang tidak boleh membuang fokus keyboard.
function keepFocus(render) {
  const key = document.activeElement?.dataset?.focus;
  render();
  if (key) document.querySelector(`[data-focus="${key}"]`)?.focus();
}

async function guarded(button, work) {
  if (button) button.disabled = true;
  try {
    await work();
  } catch (err) {
    toast(err.message, 'bad');
  } finally {
    if (button) button.disabled = false;
  }
}

/* State Pengguna Terpilih */

let usersList = [];
let selectedUserId = Number(localStorage.getItem('ab_selected_user_id')) || null;

function selectedUser() {
  return usersList.find((u) => u.id === selectedUserId) || null;
}

function setSelectedUserId(id) {
  selectedUserId = id ? Number(id) : null;
  if (selectedUserId) localStorage.setItem('ab_selected_user_id', String(selectedUserId));
  else localStorage.removeItem('ab_selected_user_id');
}

function renderUserSwitcher() {
  const select = $('#user-select');
  const meta = $('#active-user-meta');
  const usersBadge = $('#users-count');
  usersBadge.hidden = usersList.length === 0;
  usersBadge.textContent = usersList.length;

  if (usersList.length === 0) {
    setSelectedUserId(null);
    select.disabled = true;
    select.replaceChildren(h('option', { value: '' }, 'Belum ada pengguna terdaftar'));
    meta.replaceChildren(
      h(
        'button',
        {
          class: 'btn btn-primary',
          type: 'button',
          onclick: () => {
            showTab('pengguna');
            $('#user-name-input')?.focus();
          },
        },
        'Tambah pengguna pertama',
      ),
    );
    return;
  }

  if (!selectedUser()) {
    setSelectedUserId(usersList[0].id);
  }
  const current = selectedUser();
  select.disabled = false;
  select.replaceChildren(
    ...usersList.map((u) =>
      h(
        'option',
        { value: String(u.id), selected: u.id === current.id },
        `${u.name} (+${u.phone})${u.is_active ? '' : ' [Nonaktif]'}`,
      ),
    ),
  );

  const sub = current.subscription;
  meta.replaceChildren(
    h(
      'span',
      { class: `tag ${current.is_active ? 'tag-done' : 'tag-pending'}` },
      current.is_active ? 'Akses aktif' : 'Akses nonaktif',
    ),
    sub ? h('span', { class: `tag tag-sub-${sub.status}` }, sub.label) : null,
    h('span', { class: 'muted small' }, `JID: ${current.chat_jid || `${current.phone}@s.whatsapp.net`}`),
  );
}

$('#user-select').addEventListener('change', async (e) => {
  setSelectedUserId(Number(e.currentTarget.value));
  lastTaskKey = '';
  renderUserSwitcher();
  renderUsersPanel(true);
  await Promise.all([
    refreshTasks(true),
    !$('#panel-pengingat').hidden ? loadReminders() : Promise.resolve(),
    !$('#panel-riwayat').hidden ? loadArchive() : Promise.resolve(),
  ]);
});

/* Koneksi WhatsApp */

const WA_COPY = {
  starting: ['Memulai', 'Menyiapkan koneksi WhatsApp.', 'warn'],
  connecting: ['Menyambung', 'Menghubungi server WhatsApp.', 'warn'],
  qr: [
    'Menunggu scan QR',
    'Di ponsel: WhatsApp, Perangkat tertaut, Tautkan perangkat, lalu arahkan kamera ke kode ini.',
    'warn',
  ],
  open: ['Terhubung', 'Bot menerima dan membalas pesan dari pengguna aktif.', 'ok'],
  reconnecting: ['Menyambung ulang', 'Koneksi terputus. Bot mencoba lagi otomatis.', 'warn'],
  blocked: [
    'Koneksi dihentikan',
    'Server WhatsApp menolak versi Web (405) berkali-kali. Reset sesi auth_info atau perbarui Baileys, lalu tekan Sambung ulang.',
    'bad',
  ],
  logged_out: ['Sudah logout', 'Sesi dihapus dari server. Tekan Sambung ulang untuk mendapat QR baru.', 'bad'],
};

let lastWaKey = '';

function renderWa(data) {
  const { state, qr, me } = data.wa;
  const key = JSON.stringify([state, qr, me, data.allowedCount, data.totalUsers]);
  if (key === lastWaKey) return;
  lastWaKey = key;

  const [title, detail, tone] = WA_COPY[state] || [state, '', 'warn'];
  const connected = state === 'open';
  const showQr = state === 'qr' && qr;

  const info = h(
    'div',
    { class: 'grid gap-3 content-start' },
    h('p', { class: 'wa-state' }, h('span', { class: 'dot', 'data-tone': tone, 'aria-hidden': 'true' }), title),
    h('p', { class: 'muted small' }, connected && me ? `Masuk sebagai +${me}. ${detail}` : detail),
    data.allowedCount === 0
      ? h(
          'p',
          { class: 'notice' },
          h('strong', {}, 'Tidak ada pengguna aktif. '),
          'Bot menolak semua pesan (fail-closed) sampai ada pengguna aktif di tab Pengguna.',
        )
      : h(
          'p',
          { class: 'muted small' },
          `Pengguna aktif: ${data.allowedCount} dari ${data.totalUsers ?? data.allowedCount} terdaftar.`,
        ),
    h(
      'div',
      { class: 'flex flex-wrap gap-2' },
      h(
        'button',
        {
          class: 'btn',
          type: 'button',
          'data-focus': 'wa-reconnect',
          onclick: (e) =>
            guarded(e.currentTarget, async () => {
              await api('/api/wa/reconnect', { method: 'POST' });
              toast('Menyambung ulang WhatsApp.');
              await refreshStatus();
            }),
        },
        'Sambung ulang',
      ),
      state === 'logged_out'
        ? null
        : h(
            'button',
            {
              class: 'btn btn-danger',
              type: 'button',
              'data-focus': 'wa-logout',
              onclick: (e) => {
                const btn = e.currentTarget;
                confirmDialog({
                  title: 'Logout WhatsApp?',
                  body: 'Perangkat ditautkan lagi lewat QR baru. Bot berhenti membalas sampai itu selesai.',
                  confirmLabel: 'Logout WhatsApp',
                }).then((yes) => {
                  if (!yes) return;
                  guarded(btn, async () => {
                    await api('/api/wa/logout', { method: 'POST' });
                    toast('WhatsApp sudah logout.');
                    await refreshStatus();
                  });
                });
              },
            },
            'Logout WhatsApp',
          ),
    ),
  );

  const qrBlock = showQr
    ? h(
        'div',
        { class: 'qr-frame' },
        h('img', { src: qr, width: 320, height: 320, alt: 'Kode QR untuk menautkan akun WhatsApp ke bot' }),
      )
    : null;

  keepFocus(() => {
    const body = $('#wa-body');
    body.replaceChildren(h('div', { class: `wa-layout${showQr ? ' has-qr' : ''}` }, qrBlock, info));
  });
}

async function refreshStatus() {
  try {
    renderWa(await api('/api/status'));
  } catch (err) {
    lastWaKey = '';
    $('#wa-body').replaceChildren(
      h('p', { class: 'error-text' }, `Status koneksi tidak terbaca: ${err.message}. Dicoba lagi otomatis.`),
    );
  }
}

/* Manajemen Pengguna */

let lastUsersKey = '';

function usersStateKey() {
  return JSON.stringify([
    selectedUserId,
    usersList.map((u) => {
      const s = u.subscription;
      return [
        u.id,
        u.name,
        u.phone,
        u.is_active,
        u.pending_count,
        u.one_off_count,
        u.reminder_enabled,
        u.reminder_times,
        s?.type,
        s?.months,
        s?.days,
        s?.subscribed_at,
        s?.expires_at,
        s?.renewal_notified_at,
        s?.expired_notified_at,
        s?.status,
      ];
    }),
  ]);
}

function renderUsersPanel(force = false) {
  const key = usersStateKey();
  if (key === lastUsersKey && !force) return;
  lastUsersKey = key;

  const container = $('#users-list');
  container.setAttribute('aria-busy', 'false');

  keepFocus(() => {
    if (usersList.length === 0) {
      container.replaceChildren(
        h(
          'div',
          { class: 'state-box' },
          h('h3', {}, 'Belum ada pengguna terdaftar'),
          h(
            'p',
            { class: 'muted' },
            'Tambahkan nama dan nomor WhatsApp di formulir atas agar bot mulai menerima pesan dari nomor tersebut.',
          ),
        ),
      );
      return;
    }

    const nowMs = serverNowMs();
    container.replaceChildren(
      h(
        'ul',
        { class: 'users-list' },
        usersList.map((u) => {
          const isCurrent = u.id === selectedUserId;
          const oneOffPart = u.one_off_count ? ` · ${u.one_off_count} sekali jalan` : '';
          const sub = u.subscription || {
            type: 'permanent',
            permanent: true,
            status: u.is_active ? 'permanent' : 'off',
            label: u.is_active ? 'Permanen' : 'Off',
          };
          const expiresMs = !sub.permanent && sub.expires_at ? Date.parse(sub.expires_at) : NaN;
          const isStillActiveTime = Number.isFinite(expiresMs) && expiresMs > nowMs;

          const countdownEl = sub.permanent
            ? h('dd', { class: 'sub-countdown' }, 'Tanpa batas')
            : h(
                'dd',
                {
                  class: 'sub-countdown',
                  'data-expires': String(expiresMs),
                  'data-was-active': isStillActiveTime && u.is_active ? '1' : '0',
                },
                formatCountdown(expiresMs - nowMs),
              );

          const h2Status = sub.permanent
            ? 'Tidak berlaku'
            : sub.renewal_notified_at
              ? `Terkirim (${formatSubDate(sub.renewal_notified_at, u.timezone)})`
              : 'Belum dikirim';

          const offStatus = sub.permanent
            ? 'Tidak berlaku'
            : sub.expired_notified_at
              ? `Terkirim (${formatSubDate(sub.expired_notified_at, u.timezone)})`
              : 'Belum dikirim';

          return h(
            'li',
            { class: 'user-row' },
            h(
              'div',
              { class: 'user-info' },
              h(
                'div',
                { class: 'user-name-line' },
                h('span', { class: 'user-name' }, u.name),
                h('span', { class: `tag tag-sub-${sub.status}` }, sub.label),
                isCurrent ? h('span', { class: 'tag', style: 'color: var(--accent)' }, 'Sedang dipilih') : null,
              ),
              h(
                'p',
                { class: 'user-meta' },
                `+${u.phone} · ${u.pending_count ?? 0} tugas pending${oneOffPart} · ${zoneLabel(u.timezone)} · Pengingat: ${
                  u.reminder_enabled ? u.reminder_times.join(', ') : 'Mati'
                }`,
              ),
            ),
            h(
              'div',
              { class: 'user-actions' },
              isCurrent
                ? null
                : h(
                    'button',
                    {
                      class: 'btn',
                      type: 'button',
                      'data-focus': `user-pick-${u.id}`,
                      onclick: async () => {
                        setSelectedUserId(u.id);
                        lastTaskKey = '';
                        renderUserSwitcher();
                        renderUsersPanel(true);
                        await refreshTasks(true);
                        toast(`Beralih ke akun ${u.name}.`);
                      },
                    },
                    'Kelola tugas',
                  ),
              h(
                'button',
                {
                  class: 'btn',
                  type: 'button',
                  'data-focus': `user-edit-${u.id}`,
                  onclick: async () => {
                    const updated = await openEditUserDialog(u);
                    if (!updated) return;
                    applyUsersResponse(updated);
                    toast(`Data ${updated.user.name} diperbarui.`, 'ok');
                  },
                },
                'Edit',
              ),
              h(
                'button',
                {
                  class: 'btn',
                  type: 'button',
                  'data-focus': `user-toggle-${u.id}`,
                  onclick: (e) =>
                    guarded(e.currentTarget, async () => {
                      const next = !u.is_active;
                      const data = await api(`/api/users/${u.id}`, {
                        method: 'PATCH',
                        body: { is_active: next },
                      });
                      applyUsersResponse(data);
                      await refreshStatus();
                      toast(
                        next ? `Akses ${u.name} diaktifkan.` : `Akses ${u.name} dinonaktifkan.`,
                        next ? 'ok' : 'info',
                      );
                    }),
                },
                u.is_active ? 'Nonaktifkan' : 'Aktifkan',
              ),
              h(
                'button',
                {
                  class: 'btn btn-danger',
                  type: 'button',
                  'data-focus': `user-del-${u.id}`,
                  onclick: async (e) => {
                    const btn = e.currentTarget;
                    const yes = await confirmDialog({
                      title: `Hapus ${u.name}?`,
                      body: `Seluruh sesi aktif, daftar tugas, pengingat sekali jalan, dan riwayat milik +${u.phone} akan dihapus permanen.`,
                      confirmLabel: 'Hapus pengguna',
                    });
                    if (!yes) return;
                    await guarded(btn, async () => {
                      const data = await api(`/api/users/${u.id}`, { method: 'DELETE' });
                      applyUsersResponse(data);
                      await Promise.all([refreshStatus(), refreshTasks(true)]);
                      toast(`Pengguna ${u.name} dihapus.`);
                    });
                  },
                },
                'Hapus',
              ),
            ),
            h(
              'div',
              { class: 'user-sub' },
              h(
                'dl',
                { class: 'sub-grid' },
                h('div', {}, h('dt', {}, 'Paket'), h('dd', {}, planTypeLabel(sub))),
                h('div', {}, h('dt', {}, 'Mulai'), h('dd', {}, formatSubDate(sub.subscribed_at, u.timezone))),
                h(
                  'div',
                  {},
                  h('dt', {}, 'Berakhir'),
                  h('dd', {}, sub.permanent ? 'Tanpa batas waktu' : formatSubDate(sub.expires_at, u.timezone)),
                ),
                h('div', {}, h('dt', {}, 'Sisa waktu'), countdownEl),
                h('div', {}, h('dt', {}, 'Notif H-2'), h('dd', {}, h2Status)),
                h('div', {}, h('dt', {}, 'Notif Off'), h('dd', {}, offStatus)),
              ),
              h(
                'div',
                { class: 'sub-actions' },
                sub.permanent
                  ? null
                  : h(
                      'button',
                      {
                        class: 'btn',
                        type: 'button',
                        'data-focus': `user-ext-m-${u.id}`,
                        onclick: (e) =>
                          guarded(e.currentTarget, async () => {
                            const data = await api(`/api/users/${u.id}/extend`, {
                              method: 'POST',
                              body: { months: 1 },
                            });
                            applyUsersResponse(data);
                            await refreshStatus();
                            toast(`Langganan ${u.name} diperpanjang +1 bulan (30 hari).`, 'ok');
                          }),
                      },
                      '+1 Bulan',
                    ),
                sub.permanent
                  ? null
                  : h(
                      'button',
                      {
                        class: 'btn',
                        type: 'button',
                        'data-focus': `user-ext-d-${u.id}`,
                        onclick: (e) =>
                          guarded(e.currentTarget, async () => {
                            const data = await api(`/api/users/${u.id}/extend`, {
                              method: 'POST',
                              body: { days: 7 },
                            });
                            applyUsersResponse(data);
                            await refreshStatus();
                            toast(`Langganan ${u.name} diperpanjang +7 hari.`, 'ok');
                          }),
                      },
                      '+7 Hari',
                    ),
                h(
                  'button',
                  {
                    class: 'btn',
                    type: 'button',
                    'data-focus': `user-test-h2-${u.id}`,
                    onclick: (e) =>
                      guarded(e.currentTarget, async () => {
                        const data = await api(`/api/users/${u.id}/test-notice`, {
                          method: 'POST',
                          body: { kind: 'h2' },
                        });
                        toast(
                          data.sent ? `Notifikasi uji H-2 terkirim ke ${u.name}.` : data.reason || 'Gagal mengirim.',
                          data.sent ? 'ok' : 'error',
                        );
                      }),
                  },
                  'Test Notif H-2',
                ),
                h(
                  'button',
                  {
                    class: 'btn',
                    type: 'button',
                    'data-focus': `user-test-off-${u.id}`,
                    onclick: (e) =>
                      guarded(e.currentTarget, async () => {
                        const data = await api(`/api/users/${u.id}/test-notice`, {
                          method: 'POST',
                          body: { kind: 'off' },
                        });
                        toast(
                          data.sent ? `Notifikasi uji Off terkirim ke ${u.name}.` : data.reason || 'Gagal mengirim.',
                          data.sent ? 'ok' : 'error',
                        );
                      }),
                  },
                  'Test Notif Off',
                ),
              ),
            ),
          );
        }),
      ),
    );
  });
}

function applyUsersResponse(payload) {
  if (Array.isArray(payload)) {
    usersList = payload;
  } else {
    syncServerClock(payload);
    usersList = payload?.users || [];
  }
  if (usersList.length === 0) {
    setSelectedUserId(null);
  } else if (!usersList.some((u) => u.id === selectedUserId)) {
    setSelectedUserId(usersList[0].id);
  }
  renderUserSwitcher();
  renderUsersPanel();
}

async function refreshUsers() {
  try {
    const data = await api('/api/users');
    applyUsersResponse(data);
  } catch (err) {
    $('#users-list').setAttribute('aria-busy', 'false');
    $('#users-list').replaceChildren(
      h(
        'div',
        { class: 'state-box' },
        h('h3', {}, 'Daftar pengguna gagal dimuat'),
        h('p', { class: 'muted' }, err.message),
        h('button', { class: 'btn', type: 'button', style: 'margin-top: 1rem', onclick: refreshUsers }, 'Coba lagi'),
      ),
    );
  }
}

const addPlanPicker = createPlanPicker('add', { subscription: { type: 'monthly', months: 1 } });
$('#user-plan-mount').replaceChildren(addPlanPicker.el);

$('#user-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const nameInput = $('#user-name-input');
  const phoneInput = $('#user-phone-input');
  const errorEl = $('#user-form-error');
  errorEl.textContent = '';

  const name = nameInput.value.trim();
  const phone = phoneInput.value.trim();
  const timezone = $('#user-timezone-input').value;
  if (!name) {
    errorEl.textContent = 'Isi nama pengguna dulu.';
    nameInput.focus();
    return;
  }
  if (!phone) {
    errorEl.textContent = 'Isi nomor WhatsApp dulu.';
    phoneInput.focus();
    return;
  }

  let plan;
  try {
    plan = addPlanPicker.getPlan();
  } catch (err) {
    errorEl.textContent = err.message;
    return;
  }

  const button = event.submitter || $('#user-submit-btn');
  await guarded(button, async () => {
    try {
      const data = await api('/api/users', {
        method: 'POST',
        body: { name, phone, plan, timezone },
      });
      setSelectedUserId(data.user.id);
      applyUsersResponse(data);
      nameInput.value = '';
      phoneInput.value = '';
      $('#user-timezone-input').value = DEFAULT_TZ;
      addPlanPicker.reset({ subscription: { type: 'monthly', months: 1 } });
      nameInput.focus();
      await Promise.all([refreshStatus(), refreshTasks(true)]);
      toast(`Pengguna ${data.user.name} (+${data.user.phone}) ditambahkan.`, 'ok');
    } catch (err) {
      errorEl.textContent = err.message;
    }
  });
});

/* Tugas aktif */

let taskData = null;
let lastTaskKey = '';

function taskRow(task) {
  const done = task.status === 'done';
  return h(
    'li',
    { class: 'task', 'data-status': task.status },
    h('span', { class: 'task-n', 'aria-hidden': 'true' }, String(task.n)),
    h(
      'label',
      { class: 'task-main' },
      h('input', {
        type: 'checkbox',
        checked: done,
        'data-focus': `check-${task.id}`,
        onchange: (e) => setTaskStatus(task, e.currentTarget.checked ? 'done' : 'pending', e.currentTarget),
      }),
      h('span', { class: 'task-text' }, h('span', { class: 'sr-only' }, `Tugas ${task.n}: `), task.text),
    ),
    h(
      'div',
      { class: 'task-side' },
      h('span', { class: `tag ${done ? 'tag-done' : 'tag-pending'}` }, done ? 'Selesai' : 'Belum'),
      h(
        'button',
        {
          class: 'btn btn-quiet',
          type: 'button',
          'aria-label': `Hapus tugas ${task.n}`,
          'data-focus': `del-${task.id}`,
          onclick: (e) => removeTask(task, e.currentTarget),
        },
        'Hapus',
      ),
    ),
  );
}

function renderNoUserTasks() {
  taskData = null;
  lastTaskKey = 'no-user';
  $('#session-title').textContent = 'Belum ada pengguna';
  $('#session-meta').textContent = 'Tambahkan pengguna terlebih dahulu di tab Pengguna.';
  $('#tidy-session').disabled = true;
  $('#reset-session').disabled = true;
  $('#task-input').disabled = true;
  $('#task-submit-btn').disabled = true;
  $('#pending-count').hidden = true;
  const list = $('#task-list');
  list.setAttribute('aria-busy', 'false');
  list.replaceChildren(
    h(
      'div',
      { class: 'state-box' },
      h('h3', {}, 'Belum ada pengguna yang dipilih'),
      h(
        'p',
        { class: 'muted' },
        'Buka tab Pengguna untuk menambahkan nama dan nomor WhatsApp sebelum mencatat tugas.',
      ),
    ),
  );
}

function renderTasks(data, force = false) {
  taskData = data;
  const key = JSON.stringify(data);
  if (key === lastTaskKey && !force) return;
  lastTaskKey = key;

  $('#task-input').disabled = false;
  $('#task-submit-btn').disabled = false;

  const pending = data.tasks.filter((t) => t.status === 'pending').length;
  const done = data.tasks.length - pending;
  const userLabel = data.user ? `${data.user.name} (+${data.user.phone})` : '';
  $('#session-title').textContent = `Sesi aktif #${data.session.id} · ${data.user?.name || ''}`;
  $('#session-meta').textContent = data.tasks.length
    ? `${userLabel} · Dimulai ${fmtDate(data.session.created_at)}. ${done} dari ${data.tasks.length} tugas selesai.`
    : `${userLabel} · Dimulai ${fmtDate(data.session.created_at)}.`;
  $('#tidy-session').disabled = false;
  $('#reset-session').disabled = data.tasks.length === 0;

  const badge = $('#pending-count');
  badge.hidden = pending === 0;
  badge.textContent = pending;
  badge.setAttribute('aria-label', `${pending} belum selesai`);

  const list = $('#task-list');
  list.setAttribute('aria-busy', 'false');
  keepFocus(() => {
    if (data.tasks.length === 0) {
      list.replaceChildren(
        h(
          'div',
          { class: 'state-box' },
          h('h3', {}, `Belum ada tugas untuk ${data.user?.name || 'pengguna ini'}`),
          h(
            'p',
            { class: 'muted' },
            'Ketik tugas (satu baris atau beberapa baris sekaligus) di kolom atas, atau kirim pesan WhatsApp ke bot.',
          ),
        ),
      );
    } else {
      list.replaceChildren(h('ol', { class: 'tasks' }, data.tasks.map(taskRow)));
    }
  });
}

async function refreshTasks(force = false) {
  if (!selectedUserId) {
    renderNoUserTasks();
    return;
  }
  try {
    const data = await api(`/api/tasks?userId=${selectedUserId}`);
    renderTasks(data, force);
  } catch (err) {
    if (taskData && !force) return;
    $('#task-list').setAttribute('aria-busy', 'false');
    $('#task-list').replaceChildren(
      h(
        'div',
        { class: 'state-box' },
        h('h3', {}, 'Tugas gagal dimuat'),
        h('p', { class: 'muted' }, err.message),
        h(
          'button',
          { class: 'btn', type: 'button', style: 'margin-top: 1rem', onclick: () => refreshTasks(true) },
          'Coba lagi',
        ),
      ),
    );
  }
}

async function setTaskStatus(task, status, input) {
  input.disabled = true;
  try {
    renderTasks(
      await api(`/api/tasks/${task.id}?userId=${selectedUserId}`, {
        method: 'PATCH',
        body: { status, userId: selectedUserId },
      }),
      true,
    );
    refreshUsers();
  } catch (err) {
    toast(err.message, 'bad');
    await refreshTasks(true);
  }
}

async function removeTask(task, button) {
  await guarded(button, async () => {
    renderTasks(await api(`/api/tasks/${task.id}?userId=${selectedUserId}`, { method: 'DELETE' }), true);
    refreshUsers();
    toast(`Tugas ${task.n} dihapus.`);
  });
}

$('#task-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    $('#task-form').requestSubmit();
  }
});

$('#task-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!selectedUserId) return;
  const input = $('#task-input');
  const errorEl = $('#task-form-error');
  errorEl.textContent = '';
  const text = input.value.trim();
  if (!text) {
    errorEl.textContent = 'Tulis isi tugas dulu.';
    input.focus();
    return;
  }
  const button = event.submitter || event.currentTarget.querySelector('button[type="submit"]');
  await guarded(button, async () => {
    try {
      const result = await api(`/api/tasks?userId=${selectedUserId}`, {
        method: 'POST',
        body: { text, userId: selectedUserId },
      });
      renderTasks(result, true);
      input.value = '';
      input.focus();
      refreshUsers();
      if (result.added > 1) toast(`${result.added} tugas ditambahkan.`);
    } catch (err) {
      errorEl.textContent = err.message;
    }
  });
});

$('#tidy-session').addEventListener('click', async (event) => {
  if (!selectedUserId) return;
  const button = event.currentTarget;
  const doneCount = taskData ? taskData.tasks.filter((t) => t.status === 'done').length : 0;
  const pendingCount = taskData ? taskData.tasks.length - doneCount : 0;

  if (doneCount > 0) {
    const yes = await confirmDialog({
      title: `Rapihin sesi ${taskData.user?.name || ''}?`,
      body: `${doneCount} tugas selesai akan diarsipkan ke riwayat, dan ${pendingCount} tugas belum selesai dipindah ke sesi baru mulai dari nomor 1.`,
      confirmLabel: 'Rapihin sesi',
      tone: 'primary',
    });
    if (!yes) return;
  }

  await guarded(button, async () => {
    const result = await api(`/api/session/tidy?userId=${selectedUserId}`, {
      method: 'POST',
      body: { userId: selectedUserId },
    });
    renderTasks(result, true);
    refreshUsers();
    toast(result.message, result.tidied ? 'ok' : 'info');
  });
});

$('#reset-session').addEventListener('click', async (event) => {
  if (!taskData?.tasks.length || !selectedUserId) return;
  const button = event.currentTarget;
  const pending = taskData.tasks.filter((t) => t.status === 'pending').length;
  const yes = await confirmDialog({
    title: `Reset sesi ${taskData.user?.name || ''}?`,
    body: `${taskData.tasks.length} tugas (${pending} belum selesai) dipindah ke riwayat pengguna ini dan sesi baru dimulai dari kosong.`,
    confirmLabel: 'Reset sesi',
  });
  if (!yes) return;
  await guarded(button, async () => {
    const result = await api(`/api/session/reset?userId=${selectedUserId}`, {
      method: 'POST',
      body: { userId: selectedUserId },
    });
    renderTasks(result, true);
    refreshUsers();
    toast('Sesi lama diarsipkan, sesi baru dimulai.', 'ok');
  });
});

/* Pengingat Per Pengguna (Harian & Sekali Jalan) */

let reminder = null;

function nextReminderText() {
  if (!reminder) return '';
  if (!reminder.enabled) return 'Pengingat otomatis mati untuk pengguna ini.';
  const tz = reminder.timezone || DEFAULT_TZ;
  const { hour, minute } = zonedParts(new Date(), tz);
  const nowMin = hour * 60 + minute;
  const mins = reminder.times.map((t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3)));
  const upcoming = mins.find((m) => m > nowMin);
  const target = upcoming ?? mins[0] + 1440;
  const diff = target - nowMin;
  const label = reminder.times[mins.indexOf(upcoming ?? mins[0])];
  const wait = diff >= 60 ? `${Math.floor(diff / 60)} jam ${diff % 60} menit` : `${diff} menit`;
  return `Pengingat berikutnya ${upcoming == null ? 'besok ' : ''}pukul ${label} ${zoneLabel(tz)}, sekitar ${wait} lagi.`;
}

function lastReminderText() {
  const last = reminder?.last;
  if (!last) return 'Belum ada pengingat yang dikirim ke pengguna ini.';
  return last.ok
    ? `Terakhir terkirim ${fmtDate(last.at)} (${last.label}).`
    : `Pengiriman terakhir gagal ${fmtDate(last.at)}: ${last.error}`;
}

function oneOffRow(item) {
  return h(
    'li',
    { class: 'task oneoff-item' },
    h('span', { class: 'task-n', 'aria-hidden': 'true' }, String(item.n)),
    h(
      'div',
      { class: 'task-main', style: 'flex-direction: column; gap: 0.125rem; padding-top: 0.25rem' },
      h('span', { class: 'task-text font-semibold' }, item.text),
      h('span', { class: 'muted small' }, `Jadwal: ${fmtDate(item.remind_at, reminder.timezone)}`),
    ),
    h(
      'div',
      { class: 'task-side' },
      h(
        'button',
        {
          class: 'btn btn-danger',
          type: 'button',
          'data-focus': `oneoff-cancel-${item.id}`,
          'aria-label': `Batalkan pengingat ${item.n}`,
          onclick: (e) =>
            guarded(e.currentTarget, async () => {
              const res = await api(`/api/one-off-reminders/${item.id}?userId=${selectedUserId}`, {
                method: 'DELETE',
              });
              reminder.oneOffReminders = res.reminders;
              renderOneOffListOnly();
              refreshUsers();
              toast(`Pengingat "${item.text}" dibatalkan.`);
            }),
        },
        'Batalkan',
      ),
    ),
  );
}

function renderOneOffListOnly() {
  const container = $('#oneoff-list');
  if (!container || !reminder) return;
  const items = reminder.oneOffReminders || [];
  keepFocus(() => {
    if (items.length === 0) {
      container.replaceChildren(
        h(
          'div',
          { class: 'state-box' },
          h('h3', {}, `Belum ada pengingat sekali jalan untuk ${reminder.name}`),
          h(
            'p',
            { class: 'muted' },
            'Isi waktu (seperti 30m, 1j30m, atau 16:30) di formulir atas, atau ketik perintah ingetin lewat WhatsApp.',
          ),
        ),
      );
    } else {
      container.replaceChildren(h('ol', { class: 'tasks' }, items.map(oneOffRow)));
    }
  });
}

function renderReminders() {
  const draft = reminder;
  const body = $('#reminder-body');
  body.setAttribute('aria-busy', 'false');

  if (!draft) {
    body.replaceChildren(
      h(
        'div',
        { class: 'state-box' },
        h('h3', {}, 'Belum ada pengguna yang dipilih'),
        h('p', { class: 'muted' }, 'Tambahkan atau pilih pengguna terlebih dahulu untuk mengatur jadwal pengingat.'),
      ),
    );
    return;
  }

  $('#reminder-subtitle').textContent = `Pengaturan pengingat untuk ${draft.name} (+${draft.phone}). Zona waktu ${zoneLabel(draft.timezone)} (${draft.timezone}).`;
  const times = draft.times;

  keepFocus(() => {
    body.replaceChildren(
      h(
        'label',
        { class: 'switch' },
        h('input', {
          type: 'checkbox',
          role: 'switch',
          checked: draft.enabled,
          'data-focus': 'rem-enabled',
          onchange: (e) => {
            draft.enabled = e.currentTarget.checked;
            $('#switch-state').textContent = draft.enabled ? 'Aktif' : 'Mati';
            $('#next-reminder').textContent = nextReminderText();
          },
        }),
        'Pengingat harian otomatis: ',
        h('span', { id: 'switch-state' }, draft.enabled ? 'Aktif' : 'Mati'),
      ),

      h(
        'fieldset',
        { class: 'mt-6' },
        h('legend', { class: 'label' }, `Jam pengingat harian (${zoneLabel(draft.timezone)})`),
        times.map((time, i) =>
          h(
            'div',
            { class: 'time-row' },
            h('label', { class: 'sr-only', for: `time-${i}` }, `Jam pengingat ${i + 1}`),
            h('input', {
              class: 'field',
              id: `time-${i}`,
              type: 'time',
              value: time,
              required: true,
              'data-focus': `time-${i}`,
              onchange: (e) => {
                times[i] = e.currentTarget.value;
              },
            }),
            h(
              'button',
              {
                class: 'btn btn-quiet',
                type: 'button',
                disabled: times.length === 1,
                'aria-label': `Hapus jam ${time}`,
                onclick: () => {
                  times.splice(i, 1);
                  renderReminders();
                },
              },
              'Hapus jam',
            ),
          ),
        ),
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            'data-focus': 'rem-add',
            onclick: () => {
              times.push('12:00');
              renderReminders();
              document.querySelector(`[data-focus="time-${times.length - 1}"]`)?.focus();
            },
          },
          'Tambah jam',
        ),
      ),

      h(
        'div',
        { class: 'mt-6' },
        h('p', { class: 'label' }, 'Tujuan pengiriman'),
        h('p', { class: 'muted small' }, `${draft.name} (+${draft.phone}) · JID: ${draft.chat_jid}`),
      ),

      h(
        'div',
        { class: 'mt-6 grid gap-1' },
        h('p', { id: 'next-reminder' }, nextReminderText()),
        h('p', { class: 'muted small', id: 'last-reminder' }, lastReminderText()),
      ),

      h(
        'div',
        { class: 'mt-6 flex flex-wrap gap-2' },
        h(
          'button',
          {
            class: 'btn btn-primary',
            type: 'button',
            onclick: (e) =>
              guarded(e.currentTarget, async () => {
                const uniqueTimes = [...new Set(draft.times)];
                reminder = await api(`/api/reminders?userId=${selectedUserId}`, {
                  method: 'PUT',
                  body: { userId: selectedUserId, enabled: draft.enabled, times: uniqueTimes },
                });
                renderReminders();
                refreshUsers();
                toast(`Jadwal pengingat ${draft.name} disimpan.`, 'ok');
              }),
          },
          'Simpan jadwal',
        ),
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            onclick: (e) =>
              guarded(e.currentTarget, async () => {
                const result = await api(`/api/reminders/test?userId=${selectedUserId}`, {
                  method: 'POST',
                  body: { userId: selectedUserId },
                });
                const { sent, reason, ...state } = result;
                reminder = { ...reminder, last: state.last };
                $('#last-reminder').textContent = lastReminderText();
                toast(sent ? 'Pengingat tes terkirim.' : `Tidak terkirim: ${reason}`, sent ? 'ok' : 'bad');
              }),
          },
          'Kirim tes pengingat',
        ),
      ),
      h(
        'p',
        { class: 'hint' },
        'Tes dikirim ke JID/nomor pengguna terpilih dan hanya terkirim jika ada tugas pending di sesi aktifnya.',
      ),

      h('hr', { class: 'section-divider' }),

      h(
        'div',
        {},
        h('h3', { class: 'text-xl', style: 'margin-bottom: 0.25rem' }, 'Pengingat sekali jalan (One-off)'),
        h(
          'p',
          { class: 'muted small', style: 'margin-bottom: 1rem' },
          `Kirim pesan pengingat tunggal pada durasi relatif atau jam spesifik ${zoneLabel(draft.timezone)} (otomatis besok bila jam sudah lewat hari ini).`,
        ),
        h(
          'form',
          {
            id: 'oneoff-form',
            class: 'mb-5',
            novalidate: true,
            onsubmit: async (e) => {
              e.preventDefault();
              const whenInput = $('#oneoff-when');
              const textInput = $('#oneoff-text');
              const errEl = $('#oneoff-error');
              errEl.textContent = '';

              const when = whenInput.value.trim();
              const text = textInput.value.trim();
              if (!when) {
                errEl.textContent = 'Isi waktu pengingat dulu (misalnya 30m, 1j30m, atau 16:30).';
                whenInput.focus();
                return;
              }
              if (!text) {
                errEl.textContent = 'Isi pesan pengingat dulu.';
                textInput.focus();
                return;
              }

              const submitBtn = e.submitter || $('#oneoff-submit');
              await guarded(submitBtn, async () => {
                try {
                  const res = await api(`/api/one-off-reminders?userId=${selectedUserId}`, {
                    method: 'POST',
                    body: { userId: selectedUserId, when, text },
                  });
                  reminder.oneOffReminders = res.reminders;
                  whenInput.value = '';
                  textInput.value = '';
                  whenInput.focus();
                  renderOneOffListOnly();
                  refreshUsers();
                  toast(`Dijadwalkan untuk ${res.label}.`, 'ok');
                } catch (err) {
                  errEl.textContent = err.message;
                }
              });
            },
          },
          h(
            'div',
            { class: 'oneoff-grid' },
            h(
              'div',
              {},
              h('label', { class: 'label', for: 'oneoff-when' }, `Waktu / durasi (${zoneLabel(draft.timezone)})`),
              h('input', {
                class: 'field',
                id: 'oneoff-when',
                name: 'when',
                type: 'text',
                autocomplete: 'off',
                placeholder: '30m, 1j30m, atau 16:30',
                required: true,
              }),
            ),
            h(
              'div',
              {},
              h('label', { class: 'label', for: 'oneoff-text' }, 'Pesan pengingat'),
              h('input', {
                class: 'field',
                id: 'oneoff-text',
                name: 'text',
                type: 'text',
                maxlength: '500',
                autocomplete: 'off',
                placeholder: 'Misalnya: Angkat jemuran',
                required: true,
              }),
            ),
            h(
              'div',
              { class: 'oneoff-submit' },
              h('button', { class: 'btn btn-primary', type: 'submit', id: 'oneoff-submit' }, 'Tambah pengingat'),
            ),
          ),
          h('p', { class: 'error-text mt-2', id: 'oneoff-error', role: 'alert' }),
        ),
        h('div', { id: 'oneoff-list', 'aria-live': 'polite' }),
      ),
    );

    renderOneOffListOnly();
  });
}

async function loadReminders() {
  const body = $('#reminder-body');
  if (!selectedUserId) {
    reminder = null;
    renderReminders();
    return;
  }
  try {
    reminder = await api(`/api/reminders?userId=${selectedUserId}`);
    renderReminders();
  } catch (err) {
    body.setAttribute('aria-busy', 'false');
    body.replaceChildren(
      h(
        'div',
        { class: 'state-box' },
        h('h3', {}, 'Jadwal gagal dimuat'),
        h('p', { class: 'muted' }, err.message),
        h('button', { class: 'btn', type: 'button', style: 'margin-top: 1rem', onclick: loadReminders }, 'Coba lagi'),
      ),
    );
  }
}

async function refreshActiveOneOffOnly() {
  if (!selectedUserId || !reminder || $('#panel-pengingat').hidden) return;
  try {
    const data = await api(`/api/one-off-reminders?userId=${selectedUserId}`);
    const prevKey = JSON.stringify(reminder.oneOffReminders || []);
    const nextKey = JSON.stringify(data.reminders || []);
    if (prevKey !== nextKey) {
      reminder.oneOffReminders = data.reminders;
      renderOneOffListOnly();
    }
  } catch {
    // Abaikan kegagalan polling latar belakang.
  }
}

/* Riwayat Per Pengguna */

function archiveItem(session) {
  return h(
    'details',
    { class: 'archive' },
    h(
      'summary',
      {},
      h('span', { class: 'font-semibold' }, `Sesi #${session.id}`),
      h(
        'span',
        { class: 'muted small block' },
        `${fmtDate(session.created_at)} sampai ${fmtDate(session.archived_at)}. ${session.done} dari ${session.tasks.length} tugas selesai${
          session.deleted ? `, ${session.deleted} dihapus` : ''
        }.`,
      ),
    ),
    h(
      'ol',
      { class: 'tasks' },
      session.tasks.map((task) =>
        h(
          'li',
          { class: 'task', 'data-status': task.status },
          h('span', { class: 'task-n', 'aria-hidden': 'true' }, String(task.n)),
          h(
            'div',
            { class: 'task-main' },
            h(
              'span',
              { class: 'task-text' },
              h(
                'span',
                { class: 'sr-only' },
                `Tugas ${task.n}, ${task.status === 'done' ? 'selesai' : 'belum selesai'}: `,
              ),
              task.text,
            ),
          ),
          h(
            'div',
            { class: 'task-side' },
            h(
              'span',
              { class: `tag ${task.status === 'done' ? 'tag-done' : 'tag-pending'}` },
              task.status === 'done' ? 'Selesai' : 'Belum',
            ),
          ),
        ),
      ),
    ),
  );
}

async function loadArchive() {
  const body = $('#archive-body');
  if (!selectedUserId) {
    body.setAttribute('aria-busy', 'false');
    body.replaceChildren(
      h(
        'div',
        { class: 'state-box' },
        h('h3', {}, 'Belum ada pengguna yang dipilih'),
        h('p', { class: 'muted' }, 'Pilih pengguna terlebih dahulu untuk melihat riwayat sesinya.'),
      ),
    );
    return;
  }
  try {
    const { user, sessions } = await api(`/api/sessions/archived?userId=${selectedUserId}`);
    body.setAttribute('aria-busy', 'false');
    $('#archive-subtitle').textContent = `Sesi yang diarsipkan milik ${user.name} (+${user.phone}), maksimal 50 sesi terakhir.`;
    if (sessions.length === 0) {
      body.replaceChildren(
        h(
          'div',
          { class: 'state-box' },
          h('h3', {}, `Belum ada riwayat sesi untuk ${user.name}`),
          h(
            'p',
            { class: 'muted' },
            'Sesi masuk ke sini setelah Anda menekan Rapihin sesi / Reset sesi, atau pengguna mengirim perintah rapihin / reset ke bot.',
          ),
        ),
      );
      return;
    }
    body.replaceChildren(...sessions.map(archiveItem));
  } catch (err) {
    body.setAttribute('aria-busy', 'false');
    body.replaceChildren(
      h(
        'div',
        { class: 'state-box' },
        h('h3', {}, 'Riwayat gagal dimuat'),
        h('p', { class: 'muted' }, err.message),
        h('button', { class: 'btn', type: 'button', style: 'margin-top: 1rem', onclick: loadArchive }, 'Coba lagi'),
      ),
    );
  }
}

/* Tab */

const TABS = ['tugas', 'pengingat', 'riwayat', 'pengguna'];

function showTab(name, { focus = false } = {}) {
  if (!TABS.includes(name)) name = 'tugas';
  for (const t of TABS) {
    const selected = t === name;
    const tab = $(`#tab-${t}`);
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    $(`#panel-${t}`).hidden = !selected;
    if (selected && focus) tab.focus();
  }
  if (location.hash !== `#${name}`) history.replaceState(null, '', `#${name}`);
  if (name === 'pengingat') loadReminders();
  if (name === 'riwayat') loadArchive();
  if (name === 'pengguna') renderUsersPanel(true);
}

for (const t of TABS) {
  $(`#tab-${t}`).addEventListener('click', () => showTab(t));
  $(`#tab-${t}`).addEventListener('keydown', (e) => {
    const i = TABS.indexOf(t);
    const move = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (move) {
      e.preventDefault();
      showTab(TABS[(i + move + TABS.length) % TABS.length], { focus: true });
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      showTab(e.key === 'Home' ? TABS[0] : TABS.at(-1), { focus: true });
    }
  });
}

$('#logout-dashboard').addEventListener('click', async (e) => {
  await guarded(e.currentTarget, async () => {
    await api('/api/auth/logout', { method: 'POST' });
    location.href = '/login';
  });
});

/* Mulai */

async function boot() {
  await refreshUsers();
  showTab(location.hash.slice(1));
  await Promise.all([refreshStatus(), refreshTasks()]);
}

boot();

setInterval(() => {
  if (document.hidden) return;
  tickCountdowns();
}, 1000);

setInterval(() => {
  if (document.hidden) return;
  refreshStatus();
  refreshUsers();
  refreshTasks();
  if (!$('#panel-pengingat').hidden && reminder) {
    const el = $('#next-reminder');
    if (el) el.textContent = nextReminderText();
    refreshActiveOneOffOnly();
  }
}, 3000);

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    refreshStatus();
    refreshUsers();
    refreshTasks();
  }
});
