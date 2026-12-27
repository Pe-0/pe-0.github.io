/* E-Loop data layer.
   Speaks the same Auth and REST endpoints Supabase serves, so the pages behave
   the same against the local development server and against the deployed
   Supabase project. No build step, no framework - same shape as bcalc. */

const CONFIG = window.ELOOP_CONFIG || { url: '', anonKey: '' };
const BASE = (CONFIG.url || window.location.origin).replace(/\/$/, '');
const STORAGE_KEY = 'eloop.session';

const Session = {
  get() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); }
    catch (e) { return null; }
  },
  set(s) { localStorage.setItem(STORAGE_KEY, JSON.stringify(s)); },
  clear() { localStorage.removeItem(STORAGE_KEY); },
  token() { const s = this.get(); return s && s.access_token; },
};

function headers(extra) {
  const h = Object.assign({
    'Content-Type': 'application/json',
    'apikey': CONFIG.anonKey || '',
  }, extra || {});
  const t = Session.token();
  if (t) h['Authorization'] = 'Bearer ' + t;
  return h;
}

async function request(path, options) {
  const res = await fetch(BASE + path, options);
  const text = await res.text();
  let body = null;
  if (text) { try { body = JSON.parse(text); } catch (e) { body = text; } }
  if (!res.ok) {
    const err = new Error((body && (body.msg || body.message || body.error_description)) || ('Request failed (' + res.status + ')'));
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body;
}

/* ---------------- auth ---------------- */

const Auth = {
  async signUp(email, password, data) {
    const body = await request('/auth/v1/signup', {
      method: 'POST', headers: headers(),
      body: JSON.stringify({ email, password, data }),
    });
    if (body && body.access_token) Session.set(body);
    return body;
  },
  async signIn(email, password) {
    const body = await request('/auth/v1/token?grant_type=password', {
      method: 'POST', headers: headers(),
      body: JSON.stringify({ email, password }),
    });
    Session.set(body);
    return body;
  },
  async signOut() {
    Session.clear();
    window.location.href = '/login.html';
  },
  async profile() {
    const s = Session.get();
    if (!s) return null;
    if (s.profile) return s.profile;
    const uid = this.userId();
    const rows = await DB.select('profiles', { columns: 'id,role,full_name,email,phone,city,status', filters: { id: uid } });
    const p = rows && rows[0] ? rows[0] : null;
    if (p) { s.profile = p; Session.set(s); }
    return p;
  },
  userId() { const s = Session.get(); return s && s.user && s.user.id; },
};

/* ---------------- REST ---------------- */

const DB = {
  q(filters) {
    if (!filters) return '';
    const parts = [];
    Object.entries(filters).forEach(([k, v]) => {
      if (v === undefined || v === null) return;
      if (Array.isArray(v)) parts.push(k + '=in.(' + v.join(',') + ')');
      else parts.push(k + '=eq.' + encodeURIComponent(v));
    });
    return parts.length ? '&' + parts.join('&') : '';
  },
  async select(table, opts) {
    const o = opts || {};
    const params = 'select=' + encodeURIComponent(o.columns || '*') +
      this.q(o.filters) +
      (o.order ? '&order=' + encodeURIComponent(o.order) : '') +
      (o.limit ? '&limit=' + o.limit : '');
    return request('/rest/v1/' + table + '?' + params, { headers: headers() });
  },
  async selectOne(table, opts) {
    const rows = await this.select(table, opts);
    return rows && rows.length ? rows[0] : null;
  },
  async insert(table, row) {
    return request('/rest/v1/' + table, {
      method: 'POST',
      headers: headers({ 'Prefer': 'return=representation' }),
      body: JSON.stringify(row),
    });
  },
  async update(table, filters, patch) {
    return request('/rest/v1/' + table + '?' + this.q(filters).replace(/^&/, ''), {
      method: 'PATCH',
      headers: headers({ 'Prefer': 'return=representation' }),
      body: JSON.stringify(patch),
    });
  },
  async remove(table, filters) {
    return request('/rest/v1/' + table + '?' + this.q(filters).replace(/^&/, ''), {
      method: 'DELETE', headers: headers({ 'Prefer': 'return=representation' }),
    });
  },
};

/* ---------------- page helpers ---------------- */

const ROLE_LABEL = {
  seller: 'Seller account', buyer: 'Buyer account', partner: 'Data-wiping partner',
  support: 'Support team', admin: 'Administrator',
};

const HOME = {
  seller: '/seller/requests.html', buyer: '/buyer/browse.html',
  partner: '/partner/requests.html', support: '/support/inbox.html', admin: '/admin/dashboard.html',
};

async function requireUser(roles) {
  const session = Session.get();
  if (!session || !session.access_token) {
    window.location.href = '/login.html?next=' + encodeURIComponent(window.location.pathname);
    return null;
  }
  let profile;
  try { profile = await Auth.profile(); }
  catch (e) { Session.clear(); window.location.href = '/login.html'; return null; }
  if (!profile) { Session.clear(); window.location.href = '/login.html'; return null; }
  if (profile.status === 'suspended') {
    document.body.innerHTML = '<div style="padding:48px;font-family:Inter,Arial,sans-serif">' +
      '<h1>Account suspended</h1><p>This account cannot use E-Loop. Contact support.</p></div>';
    return null;
  }
  if (roles && roles.length && !roles.includes(profile.role)) {
    window.location.href = HOME[profile.role] || '/login.html';
    return null;
  }
  return profile;
}

function initials(name) {
  return (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');
}

function money(v) {
  if (v === null || v === undefined || v === '') return '—';
  return Number(v).toLocaleString('en-EG', { maximumFractionDigits: 0 }) + ' EGP';
}

function timeAgo(iso) {
  const then = new Date(iso).getTime();
  const mins = Math.max(0, Math.round((Date.now() - then) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return mins + ' min ago';
  const hours = Math.round(mins / 60);
  if (hours < 24) return hours + (hours === 1 ? ' hour ago' : ' hours ago');
  const days = Math.round(hours / 24);
  if (days < 30) return days + (days === 1 ? ' day ago' : ' days ago');
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function when(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function escapeHtml(s) {
  return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function toast(message, kind) {
  let box = document.getElementById('toasts');
  if (!box) {
    box = document.createElement('div');
    box.id = 'toasts';
    document.body.appendChild(box);
  }
  const el = document.createElement('div');
  el.className = 'toast' + (kind ? ' ' + kind : '');
  el.textContent = message;
  box.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

function badge(status) {
  const s = String(status || '');
  const cls = /Confirmed|Accepted|Selected|Sold|Active|Paid|Resolved|Success/i.test(s) ? 'success'
    : /Rejected|Cancelled|Suspended|Not selected/i.test(s) ? 'danger'
      : 'pending';
  return '<span class="badge ' + cls + '">' + escapeHtml(s) + '</span>';
}

/* Sidebar + shell, shared by every page. Items follow Phase 7 Table 1 and the
   navigation map of Figure 1. */
const NAV = {
  seller: [
    ['My devices', '/seller/requests.html', 'requests'],
    ['Add a device', '/seller/add-device.html', 'add'],
    ['Your offers', '/seller/offers.html', 'offers'],
    ['Data wiping', '/seller/wiping.html', 'wiping'],
    ['Contact support', '/support/contact.html', 'support'],
  ],
  buyer: [
    ['Browse devices', '/buyer/browse.html', 'browse'],
    ['My offers', '/buyer/offers.html', 'offers'],
    ['Contact support', '/support/contact.html', 'support'],
  ],
  partner: [
    ['Wiping requests', '/partner/requests.html', 'requests'],
    ['Ratings and reviews', '/partner/ratings.html', 'ratings'],
    ['Contact support', '/support/contact.html', 'support'],
  ],
  support: [
    ['Support chats', '/support/inbox.html', 'inbox'],
  ],
  admin: [
    ['Dashboard', '/admin/dashboard.html', 'dashboard'],
    ['Manage users', '/admin/users.html', 'users'],
    ['Review ratings', '/admin/ratings.html', 'ratings'],
    ['Staff and partners', '/admin/accounts.html', 'accounts'],
  ],
};

function shell(profile, active, options) {
  const opts = options || {};
  const items = (NAV[profile.role] || []).map(([label, href, key]) =>
    '<a href="' + href + '" class="' + (key === active ? 'active' : '') + '">' + label + '</a>').join('');
  const common = '<div class="nav-label">Updates</div>' +
    '<a href="/notifications.html" class="' + (active === 'notifications' ? 'active' : '') + '">Notifications <span class="count" id="nav-notif" hidden>0</span></a>' +
    '<a href="/history.html" class="' + (active === 'history' ? 'active' : '') + '">Transaction history</a>';
  return '' +
    '<header class="mobile-bar">' +
      '<button class="menu-btn" id="menu-btn" type="button" aria-label="Open the menu" aria-expanded="false" aria-controls="app-nav">' +
        '<span></span><span></span><span></span></button>' +
      '<span class="mobile-brand">E-Loop</span>' +
      '<a class="mobile-alerts" href="/notifications.html" aria-label="Notifications">' +
        '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">' +
          '<path d="M18 8a6 6 0 1 0-12 0c0 6-2 7-2 7h16s-2-1-2-7" /><path d="M10.3 20a2 2 0 0 0 3.4 0" />' +
        '</svg>' +
        '<span class="count" id="mobile-notif" hidden>0</span></a>' +
    '</header>' +
    '<div class="nav-backdrop" id="nav-backdrop" hidden></div>' +
    '<aside class="sidebar" id="app-nav">' +
      '<a class="brand" href="' + (HOME[profile.role] || '/') + '"><span class="brand-mark">E</span>' +
        '<span><span class="brand-name">E-Loop</span><span class="brand-sub">Sell · Recycle</span></span></a>' +
      '<nav class="nav">' + items + common + '</nav>' +
      '<div class="sidebar-foot">' +
        '<div class="avatar">' + initials(profile.full_name) + '</div>' +
        '<div class="who">' + escapeHtml(profile.full_name) + '<small>' + ROLE_LABEL[profile.role] + '</small></div>' +
        '<button class="btn ghost small" id="signout" title="Sign out">⏻</button>' +
      '</div>' +
    '</aside>';
}

async function mountShell(profile, active) {
  const host = document.getElementById('shell');
  if (host) host.outerHTML = shell(profile, active);
  const out = document.getElementById('signout');
  if (out) out.addEventListener('click', () => Auth.signOut());

  // Phone navigation: the three-line button opens the same navigation the
  // desktop sidebar shows. It closes on any link, on the backdrop and on Escape.
  const nav = document.getElementById('app-nav');
  const btn = document.getElementById('menu-btn');
  const backdrop = document.getElementById('nav-backdrop');
  function setMenu(open) {
    if (!nav || !btn) return;
    nav.classList.toggle('open', open);
    document.body.classList.toggle('nav-open', open);
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    btn.setAttribute('aria-label', open ? 'Close the menu' : 'Open the menu');
    if (backdrop) backdrop.hidden = !open;
  }
  if (btn) btn.addEventListener('click', () => setMenu(!nav.classList.contains('open')));
  if (backdrop) backdrop.addEventListener('click', () => setMenu(false));
  if (nav) nav.addEventListener('click', e => { if (e.target.closest('a')) setMenu(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') setMenu(false); });
  // unread notifications count
  try {
    const rows = await DB.select('notifications', { columns: 'id', filters: { user_id: profile.id, read_at: null }, limit: 50 });
    const count = rows ? rows.length : 0;
    ['nav-notif', 'mobile-notif'].forEach(id => {
      const el = document.getElementById(id);
      if (el && count) { el.textContent = count; el.hidden = false; }
    });
  } catch (e) { /* the count is decoration; never block the page on it */ }
}

/* Photo helpers: images live in Supabase Storage in production and on disk in
   development; both are reached by URL stored in device_photos.storage_path. */
function photoUrl(path) {
  if (!path) return '';
  if (/^https?:/.test(path)) return path;
  return (CONFIG.storageUrl || (BASE + '/storage/v1/object/public/eloop')) + '/' + path;
}
