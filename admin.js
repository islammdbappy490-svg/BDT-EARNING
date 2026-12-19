/* BDT EARNING — Admin Panel (Firebase Auth + admins/<uid> = true) */
(function () {
  'use strict';
  const cfg = window.BDT_FIREBASE_CONFIG || {};
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const r2 = (n) => Math.round(Number(n) * 100) / 100;
  function toast(m) { const t = $('toast'); t.innerText = m; t.classList.add('show'); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2800); }
  function show(id, on) { $(id).classList.toggle('hide', !on); }
  if (!cfg.apiKey || cfg.apiKey.indexOf('PASTE_') === 0) {
    show('loginBox', true); $('loginErr').innerText = 'firebase-config.js এ apiKey বসানো হয়নি।'; return;
  }
  firebase.initializeApp(cfg);
  const auth = firebase.auth(), db = firebase.database(), TS = firebase.database.ServerValue.TIMESTAMP;
  let config = {}, users = {}, wds = {}, unsubs = [], me = null, currentUid = null, noticeAll = {};

  window.switchTab = function (id, el) {
    document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach((c) => c.classList.remove('active'));
    el.classList.add('active'); $('tab-' + id).classList.add('active');
  };
  window.login = async function () {
    $('loginErr').innerText = '';
    try { await auth.signInWithEmailAndPassword($('l-email').value.trim(), $('l-pass').value); }
    catch (e) { $('loginErr').innerText = e.code === 'auth/invalid-credential' || e.code === 'auth/wrong-password' ? 'ইমেইল বা পাসওয়ার্ড ভুল' : (e.message || e.code); }
  };
  window.logout = function () { unsubs.forEach((f) => f()); unsubs = []; closeUser(); auth.signOut(); };

  auth.onAuthStateChanged(async (u) => {
    me = u; show('logoutBtn', !!u);
    if (!u) { show('loginBox', true); show('denied', false); show('panel', false); return; }
    show('loginBox', false);
    let ok = false;
    try { ok = (await db.ref('admins/' + u.uid).once('value')).val() === true; } catch (e) { ok = false; }
    if (!ok) { $('myUid').value = u.uid; show('denied', true); show('panel', false); return; }
    show('denied', false); show('panel', true); start();
  });

  function on(path, cb, q) {
    const r = q || db.ref(path); const h = r.on('value', cb, (e) => toast('Read error: ' + path + ' (' + e.code + ')'));
    unsubs.push(() => r.off('value', h));
  }
  function start() {
    unsubs.forEach((f) => f()); unsubs = [];
    on('config', (s) => { config = s.val() || {}; fillSettings(); renderMethods(); renderAdsAndTasks(); });
    on('users', (s) => { users = s.val() || {}; buildWds(); renderUsers(); renderWithdrawals(); }, db.ref('users').limitToFirst(300));
    on('noticeAll', (s) => { noticeAll = s.val() || {}; renderNotices(); }, db.ref('noticeAll').limitToLast(30));
  }
  const num = (id) => Number($(id).value);
  const maxClaim = () => Number(config.maxClaim || 0);
  // ---- কয়েন সিস্টেম ----
  const coinOn = () => config.coinMode === true;
  const rateNow = () => { const r = Number(config.coinRate); return r > 0 ? r : 0; };
  const taka = () => config.currencySymbol || '৳';
  const unit = () => coinOn() ? (config.coinName || 'কয়েন') : taka();
  const rawN = (n) => String(r2(Number(n) || 0)); // number input-এর জন্য (কমা ছাড়া)
  const nf = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
  const takaOf = (c) => rateNow() ? nf(Number(c) / rateNow()) : '?';
  const isLegacyTs = (ts) => coinOn() && config.coinMigration && Number(ts) > 0 && Number(ts) < Number(config.coinMigration.at || 0);

  // ----- General -----
  function fillSettings() {
    $('demoMode').checked = config.demoMode !== false;
    ['botUsername', 'currencySymbol', 'tutorialLink', 'supportLink', 'withdrawNotice'].forEach((k) => { if (document.activeElement !== $(k)) $(k).value = config[k] || ''; });
    ['maxClaim', 'dailyBonusAmount', 'refBonus', 'minWithdraw', 'dailyAdLimit', 'adReward', 'minAdSeconds'].forEach((k) => { if (document.activeElement !== $(k)) $(k).value = config[k] === undefined ? '' : config[k]; });
    if (document.activeElement !== $('refLinkStyle')) $('refLinkStyle').value = config.refLinkStyle === 'main' ? 'main' : 'short';
    if ($('adRewardMode') && document.activeElement !== $('adRewardMode')) $('adRewardMode').value = config.adRewardMode === 'instant' ? 'instant' : 'server';
    ['coinRate', 'coinName'].forEach((k) => { if ($(k) && document.activeElement !== $(k)) $(k).value = config[k] === undefined ? '' : config[k]; });
    renderCoinStatus();
    const wn = config.welcomeNotice || {};
    if ($('wn-on') && document.activeElement !== $('wn-title') && document.activeElement !== $('wn-text')) { $('wn-on').checked = wn.enabled === true; $('wn-title').value = wn.title || ''; $('wn-text').value = wn.text || ''; }
    updateRefPreview();
  }
  function renderCoinStatus() {
    const el = $('coinStatus'); if (!el) return;
    const m = config.coinMigration || {}, r = Number($('coinRate').value) || rateNow();
    let h = '';
    if (coinOn()) h = '✅ কয়েন মোড চালু। রূপান্তর হয়েছে ' + nf(m.rate) + ' কয়েন = ১ ' + taka() + ' রেটে।' + (rateNow() ? '<br>বর্তমান পেআউট রেট: <b>' + nf(rateNow()) + ' ' + unit() + ' = ১ ' + taka() + '</b>' : '');
    else if (m.state === 'running') h = '⏳ রূপান্তর অসম্পূর্ণ (রেট ' + nf(m.rate) + ')। নিচের বাটন চাপলে বাকিটা শেষ হবে।';
    else h = 'এখনও টাকার মোডে আছে। রেট লিখে Save করুন, তারপর রূপান্তর বাটন চাপুন।' + (r ? '<br>উদাহরণ: ৮৫.২৪ ' + taka() + ' → <b>' + nf(85.24 * r) + '</b> কয়েন' : '');
    el.innerHTML = h;
    const b = $('convertBtn'); if (b) b.style.display = coinOn() ? 'none' : '';
  }
  function updateRefPreview() {
    const el = $('refPreview'); if (!el) return;
    const bot = ($('botUsername').value || '').replace('@', '').trim() || 'আপনার_বোট';
    el.textContent = $('refLinkStyle').value === 'main' ? 'https://t.me/' + bot + '?startapp=UID' : 'https://t.me/' + bot + '/app?startapp=UID';
  }
  ['refLinkStyle', 'botUsername'].forEach((id) => { $(id).addEventListener('input', updateRefPreview); $(id).addEventListener('change', updateRefPreview); });
  window.renderCoinStatus = function () { renderCoinStatus(); };
  window.saveSettings = function () {
    const mc = num('maxClaim'), db_ = num('dailyBonusAmount'), rb = num('refBonus'), mw = num('minWithdraw');
    if ([mc, db_, rb, mw].some((x) => isNaN(x) || x < 0)) return toast('সংখ্যাগুলো সঠিক দিন');
    if (mc <= 0) return toast('Max Single Reward ০ এর বেশি হতে হবে');
    if (db_ > mc || rb > mc) return toast('Bonus/Referral Max Single Reward এর বেশি হতে পারবে না');
    if (mw <= 0) return toast('Minimum Withdraw ০ এর বেশি হতে হবে');
    const cr = $('coinRate').value === '' ? 0 : num('coinRate');
    if (isNaN(cr) || cr < 0) return toast('কয়েন রেট সঠিক দিন');
    if (coinOn() && !(cr > 0)) return toast('কয়েন মোডে রেট ০ হতে পারবে না');
    const up_ = {
      coinName: $('coinName').value.trim().slice(0, 20) || 'কয়েন'
    };
    if (cr > 0) up_.coinRate = cr;
    db.ref('config').update(Object.assign(up_, {
      demoMode: $('demoMode').checked, botUsername: $('botUsername').value.trim().replace('@', ''), currencySymbol: $('currencySymbol').value.trim() || '৳',
      maxClaim: mc, dailyBonusAmount: db_, refBonus: rb, tutorialLink: $('tutorialLink').value.trim(), supportLink: $('supportLink').value.trim(),
      minWithdraw: mw, withdrawNotice: $('withdrawNotice').value,
      refLinkStyle: $('refLinkStyle').value === 'main' ? 'main' : 'short'
    })).then(() => toast('Saved!')).catch((e) => toast('Error: ' + e.code));
  };

  // ----- Payment methods -----
  function renderMethods() {
    const m = config.paymentMethods || {}, el = $('methodsList'); el.innerHTML = '';
    const keys = Object.keys(m);
    if (!keys.length) { el.innerHTML = '<p class="muted">কোনো মেথড নেই</p>'; return; }
    keys.forEach((k) => {
      const row = document.createElement('div'); row.className = 'row';
      const l = document.createElement('div'); l.innerHTML = '<b>' + esc(m[k].name) + '</b> <span class="pill ' + (m[k].enabled ? 'pill-on' : 'pill-off') + '">' + (m[k].enabled ? 'ON' : 'OFF') + '</span>';
      const r = document.createElement('div'); r.style.display = 'flex'; r.style.gap = '6px';
      const t = document.createElement('button'); t.className = 'btn btn-small ' + (m[k].enabled ? 'btn-gray' : 'btn-green'); t.textContent = m[k].enabled ? 'Disable' : 'Enable';
      t.onclick = () => db.ref('config/paymentMethods/' + k + '/enabled').set(!m[k].enabled).then(() => toast('Updated'));
      const d = document.createElement('button'); d.className = 'btn btn-red btn-small'; d.innerHTML = '<i class="fas fa-trash"></i>';
      d.onclick = () => { if (confirm('মেথডটি মুছবেন?')) db.ref('config/paymentMethods/' + k).remove().then(() => toast('Removed')); };
      r.appendChild(t); r.appendChild(d); row.appendChild(l); row.appendChild(r); el.appendChild(row);
    });
  }
  window.addMethod = function () {
    const name = $('pmName').value.trim(); if (!name) return toast('নাম দিন');
    const id = db.ref('config/paymentMethods').push().key;
    db.ref('config/paymentMethods/' + id).set({ name: name.slice(0, 40), enabled: true }).then(() => { $('pmName').value = ''; toast('Added'); });
  };

  // ----- Ads & tasks -----
  function renderAdsAndTasks() {
    const slots = config.adSlots || {};
    if (!$('adsContainer').dataset.built || !$('adsContainer').contains(document.activeElement)) {
      let h = '';
      for (let i = 0; i < 4; i++) {
        const s = slots[i] || { network: 'none', id: '' };
        h += '<div style="background:#f9f9f9;padding:15px;border-radius:12px;border:1px solid #e1e1e1;margin-bottom:12px;"><b style="color:var(--primary)">Slot ' + (i + 1) + '</b>' +
          '<select id="adNet_' + i + '" style="margin:10px 0;">' + ['none', 'adsgram', 'monetag'].map((n) => '<option value="' + n + '"' + (s.network === n ? ' selected' : '') + '>' + (n === 'none' ? 'Disabled' : n) + '</option>').join('') + '</select>' +
          '<input type="text" id="adId_' + i + '" value="' + esc(s.id || '') + '" placeholder="Block ID / Zone ID"></div>';
      }
      $('adsContainer').innerHTML = h; $('adsContainer').dataset.built = '1';
    }
    const tasks = config.webTasks || {}, el = $('tasksList'); el.innerHTML = '';
    const keys = Object.keys(tasks);
    if (!keys.length) el.innerHTML = '<p class="muted">No tasks</p>';
    keys.forEach((k) => {
      const t = tasks[k], row = document.createElement('div'); row.className = 'row';
      const l = document.createElement('div'); l.innerHTML = '<b>' + esc(t.name) + '</b> <span class="pill pill-on">+' + esc(t.reward) + '</span><br><small class="muted" style="word-break:break-all">' + esc(t.url) + '</small>';
      const d = document.createElement('button'); d.className = 'btn btn-red btn-small'; d.innerHTML = '<i class="fas fa-trash"></i>';
      d.onclick = () => { if (confirm('টাস্ক মুছবেন?')) db.ref('config/webTasks/' + k).remove().then(() => toast('Deleted')); };
      row.appendChild(l); row.appendChild(d); el.appendChild(row);
    });
  }
  window.saveAds = function () {
    const lim = num('dailyAdLimit'), rw = num('adReward'), mas = $('minAdSeconds').value === '' ? 15 : num('minAdSeconds');
    if (isNaN(lim) || lim < 0 || isNaN(rw) || rw < 0 || isNaN(mas) || mas < 0 || mas > 120) return toast('সংখ্যা সঠিক দিন (সময় ০-১২০ সেকেন্ড)');
    if (rw > maxClaim()) return toast('Reward, Max Single Reward এর বেশি হতে পারবে না');
    const slots = {};
    for (let i = 0; i < 4; i++) slots[i] = { network: $('adNet_' + i).value, id: $('adId_' + i).value.trim() };
    db.ref('config').update({ dailyAdLimit: Math.floor(lim), adReward: rw, minAdSeconds: Math.floor(mas), adRewardMode: $('adRewardMode').value === 'instant' ? 'instant' : 'server', adSlots: slots }).then(() => toast('Saved!')).catch((e) => toast('Error: ' + e.code));
  };
  window.addTask = function () {
    const name = $('taskName').value.trim(), reward = num('taskReward'), url = $('taskUrl').value.trim(), icon = $('taskIcon').value.trim();
    if (!name || !(reward > 0) || !/^https:\/\//.test(url)) return toast('নাম, রিওয়ার্ড ও https লিংক দিন');
    if (reward > maxClaim()) return toast('Reward, Max Single Reward এর বেশি হতে পারবে না');
    if (icon && !/^https:\/\//.test(icon)) return toast('Icon লিংক https হতে হবে');
    const id = 'task_' + Date.now();
    db.ref('config/webTasks/' + id).set({ name: name, reward: reward, url: url, icon: icon }).then(() => {
      ['taskName', 'taskReward', 'taskUrl', 'taskIcon'].forEach((x) => { $(x).value = ''; }); toast('Task Added');
    });
  };

  // ----- Withdrawals (users/<uid>/wd/<id> থেকে) -----
  function buildWds() {
    wds = {};
    Object.keys(users).forEach((uid) => {
      const w = users[uid].wd || {};
      Object.keys(w).forEach((id) => { wds[uid + '|' + id] = Object.assign({ userId: uid, wid: id }, w[id]); });
    });
  }
  function card(id, w, pending) {
    const d = document.createElement('div'); d.className = 'wd-card';
    const st = w.status === 'pending' ? 'pill-pending' : (w.status === 'approved' ? 'pill-on' : 'pill-off');
    d.innerHTML = '<div class="wd-head"><span style="color:#0984e3">' + esc(w.method) + '</span><span style="color:var(--primary)">' + (isLegacyTs(w.timestamp) ? esc(w.amount) + ' ' + esc(taka()) + ' (পুরোনো)' : (coinOn() ? esc(nf(w.amount)) + ' ' + esc(unit()) + ' ≈ <b style="color:#d63031">' + esc(takaOf(w.amount)) + ' ' + esc(taka()) + '</b>' : esc(w.amount) + ' ' + esc(taka()))) + '</span></div>' +
      '<div class="wd-info"><b>Account:</b> <span style="color:#d63031;font-weight:800">' + esc(w.account) + '</span><br><b>Name:</b> ' + esc(w.userName) + '<br><b>UID:</b> <small>' + esc(w.userId) + '</small><br><small class="muted">' + esc(new Date(w.timestamp).toLocaleString()) + '</small> <span class="pill ' + st + '">' + esc(w.status) + '</span></div>';
    if (pending) {
      const a = document.createElement('div'); a.className = 'wd-actions';
      const ok = document.createElement('button'); ok.className = 'btn btn-green btn-small'; ok.style.flex = '1'; ok.innerHTML = '<i class="fas fa-check"></i> Approve'; ok.onclick = () => approve(id, w);
      const no = document.createElement('button'); no.className = 'btn btn-red btn-small'; no.style.flex = '1'; no.innerHTML = '<i class="fas fa-times"></i> Reject'; no.onclick = () => reject(id, w);
      a.appendChild(ok); a.appendChild(no); d.appendChild(a);
    }
    return d;
  }
  function renderWithdrawals() {
    const p = $('wd-pending'), dn = $('wd-done'); p.innerHTML = ''; dn.innerHTML = '';
    const ids = Object.keys(wds).sort((a, b) => wds[b].timestamp - wds[a].timestamp);
    const pend = ids.filter((i) => wds[i].status === 'pending'), done = ids.filter((i) => wds[i].status !== 'pending').slice(0, 30);
    if (!pend.length) p.innerHTML = '<p class="muted" style="text-align:center;padding:20px">No Pending Requests</p>';
    pend.forEach((i) => p.appendChild(card(i, wds[i], true)));
    done.forEach((i) => dn.appendChild(card(i, wds[i], false)));
  }
  function statusPaths(w, status) {
    const up = {}, base = 'users/' + w.userId + '/wd/' + w.wid;
    up[base + '/status'] = status; up[base + '/processedAt'] = TS;
    return up;
  }
  async function approve(id, w) {
    if (!confirm('Approve করবেন? (Demo — বাস্তব টাকা যাবে না)')) return;
    try { await db.ref().update(statusPaths(w, 'approved')); toast('Approved'); } catch (e) { toast('Error: ' + e.code); }
  }
  async function reject(id, w) {
    if (!confirm('Reject করে ব্যালেন্স ফেরত দেবেন?')) return;
    try {
      await db.ref().update(statusPaths(w, 'rejected')); // pending না হলে Rules আটকায় → দ্বিগুণ রিফান্ড হয় না
    } catch (e) { return toast('Reject ব্যর্থ: ' + e.code); }
    try {
      const refund = isLegacyTs(w.timestamp) ? r2(Number(w.amount) * Number(config.coinMigration.rate || rateNow())) : Number(w.amount);
      const res = await db.ref('users/' + w.userId + '/balance').transaction((cur) => r2((cur || 0) + refund));
      const nb = res.snapshot.val();
      const lb = await db.ref('leaderboard/' + w.userId).once('value');
      if (lb.exists()) await db.ref('leaderboard/' + w.userId + '/balance').set(nb);
      toast('Rejected & Refunded');
    } catch (e) { alert('স্ট্যাটাস Rejected হয়েছে কিন্তু রিফান্ড ব্যর্থ (' + e.code + '). UID: ' + w.userId + ', Amount: ' + w.amount + '. Users ট্যাব থেকে ব্যালেন্স যাচাই করুন।'); }
  }

  // ----- Users list -----
  const bdDate = () => new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const fmtTime = (t) => (Number(t) > 0 ? new Date(Number(t)).toLocaleString() : '—');
  const money = (n) => (coinOn() ? nf(n) : Number(n || 0).toFixed(2));

  window.renderUsers = function () {
    const q = $('userSearch').value.trim().toLowerCase(), el = $('usersList'); el.innerHTML = '';
    const ids = Object.keys(users).filter((i) => !q || ((users[i].name || '') + ' ' + (users[i].email || '') + ' ' + i).toLowerCase().indexOf(q) >= 0);
    $('userCount').innerText = '(' + Object.keys(users).length + ')';
    if (!ids.length) { el.innerHTML = '<p class="muted">কোনো ইউজার নেই</p>'; return; }
    ids.forEach((i) => {
      const u = users[i], row = document.createElement('div'); row.className = 'row u-row';
      const l = document.createElement('div'); l.style.minWidth = '0';
      l.innerHTML = '<b>' + esc(u.name) + '</b> <span class="pill ' + (u.banned ? 'pill-off' : 'pill-on') + '">' + (u.banned ? 'BANNED' : 'ACTIVE') + '</span><br><small class="muted" style="word-break:break-all">' + esc(u.email) + '</small>' +
        '<div class="u-stats"><span>Balance: <b>' + esc(money(u.balance)) + '</b></span><span>Earned: <b>' + esc(money(u.totalEarned)) + '</b></span></div>';
      const b = document.createElement('button'); b.className = 'btn btn-small ' + (u.banned ? 'btn-green' : 'btn-red'); b.style.width = 'auto'; b.textContent = u.banned ? 'Unban' : 'Ban';
      b.onclick = (ev) => { ev.stopPropagation(); setBan(i, u, !u.banned); };
      row.onclick = () => openUser(i);
      row.appendChild(l); row.appendChild(b); el.appendChild(row);
    });
  };
  async function setBan(uid, u, ban) {
    if (!confirm((ban ? 'Ban' : 'Unban') + ' করবেন? ' + u.name)) return;
    let refs = 0;
    if (!ban) { try { (await db.ref('referrals/' + uid).once('value')).forEach((c) => { if (c.child('claimed').val() === true) refs++; }); } catch (e) { /* ঐচ্ছিক */ } }
    const up = {}; up['users/' + uid + '/banned'] = ban;
    up['leaderboard/' + uid] = ban ? null : { name: u.name, balance: u.balance, referrals: refs };
    try { await db.ref().update(up); toast(ban ? 'Banned' : 'Unbanned'); } catch (e) { toast('Error: ' + e.code); }
  }

  // ----- Leaderboard referral sync (সবার জন্য একসাথে) -----
  window.syncReferrals = async function () {
    if (!confirm('সব ইউজারের Leaderboard-এর রেফারেল সংখ্যা আসল সংখ্যার সাথে মেলানো হবে। চালাবেন?')) return;
    try {
      toast('সিঙ্ক চলছে…');
      const lb = (await db.ref('leaderboard').once('value')).val() || {};
      let fixed = 0;
      for (const id of Object.keys(users)) {
        if (!lb[id]) continue; // leaderboard নোড না থাকলে স্পর্শ করা হয় না
        let n = 0;
        (await db.ref('referrals/' + id).once('value')).forEach((c) => { if (c.child('claimed').val() === true) n++; });
        if (Number(lb[id].referrals || 0) !== n) { await db.ref('leaderboard/' + id + '/referrals').set(n); fixed++; }
      }
      toast('সিঙ্ক শেষ: ' + fixed + ' জনের সংখ্যা ঠিক হয়েছে');
    } catch (e) { toast('Error: ' + (e.code || e.message)); }
  };

  // ----- টাকা → কয়েন রূপান্তর (একবারই; মাঝপথে থামলে আবার চাপলে বাকিটা চলবে) -----
  let converting = false;
  window.convertToCoins = async function () {
    if (converting) return;
    if (coinOn()) return toast('আগেই কয়েন মোডে আছে');
    let m = (await db.ref('config/coinMigration').once('value')).val() || {};
    const rate = m.state === 'running' ? Number(m.rate) : num('coinRate');
    if (!(rate > 0)) return toast('আগে কয়েন রেট লিখুন (যেমন ১০০০)');
    if (m.state !== 'running' && Math.abs(rate - rateNow()) > 1e-9) return toast('আগে রেটটি Save করুন');
    if (!confirm('সব ইউজারের Balance ও Earned × ' + rate + ' হবে এবং Reward/Bonus/Min Withdraw সহ সব কনফিগও কয়েনে বদলে যাবে।\n\nএটা একবারই করা যায়। রূপান্তরের আগে Firebase ডেটা Export করে রাখুন। চালাবেন?')) return;
    converting = true; $('convertBtn').disabled = true;
    try {
      if (m.state !== 'running') await db.ref('config/coinMigration').set({ state: 'running', rate: rate, at: TS });
      m = (await db.ref('config/coinMigration').once('value')).val();
      const all = (await db.ref('users').once('value')).val() || {};
      const done = m.done || {}, ids = Object.keys(all);
      let n = 0;
      for (const id of ids) {
        if (done[id]) continue;
        toast('রূপান্তর চলছে… ' + (++n) + '/' + ids.filter((x) => !done[x]).length);
        const tr = (cur) => { if (cur === null) return cur; return r2(Number(cur) * rate); };
        await db.ref('users/' + id + '/balance').transaction(tr);
        await db.ref('users/' + id + '/totalEarned').transaction(tr);
        const nb = (await db.ref('users/' + id + '/balance').once('value')).val();
        const lb = await db.ref('leaderboard/' + id).once('value');
        if (lb.exists()) await db.ref('leaderboard/' + id + '/balance').set(nb);
        await db.ref('config/coinMigration/done/' + id).set(true);
      }
      // কনফিগের রিওয়ার্ড/বোনাস/সীমা কয়েনে + মোড চালু (একটি atomic লেখা)
      const c = (await db.ref('config').once('value')).val() || {}, up = {};
      ['maxClaim', 'dailyBonusAmount', 'refBonus', 'minWithdraw', 'adReward'].forEach((k) => { if (c[k] !== undefined) up['config/' + k] = r2(Number(c[k]) * rate); });
      Object.keys(c.webTasks || {}).forEach((k) => { up['config/webTasks/' + k + '/reward'] = r2(Number(c.webTasks[k].reward || 0) * rate); });
      up['config/coinRate'] = rate; up['config/coinMode'] = true; up['config/coinMigration/state'] = 'done'; up['config/coinMigration/done'] = null;
      await db.ref().update(up);
      toast('রূপান্তর শেষ! ' + ids.length + ' জন ইউজার');
    } catch (e) { toast('Error: ' + (e.code || e.message) + ' — আবার বাটন চাপলে বাকিটা চলবে'); }
    converting = false; if ($('convertBtn')) $('convertBtn').disabled = false;
  };

  // ----- User detail modal -----
  window.closeUser = function () { currentUid = null; $('userModal').classList.remove('open'); };

  window.openUser = function (uid) {
    const u = users[uid]; if (!u) return;
    currentUid = uid;
    const date = bdDate(), limit = Number(config.dailyAdLimit || 0);
    const counts = (u.monetagAdCounts && u.monetagAdCounts[date]) || {};
    let slotsHtml = '';
    for (let i = 0; i < 4; i++) slotsHtml += '<div class="mini-row"><span>Ad Slot ' + (i + 1) + '</span><b>' + Number(counts[i] || 0) + ' / ' + limit + '</b></div>';

    const claims = u.monetagClaims || {}, claimIds = Object.keys(claims);
    const lastClaims = claimIds.map((k) => Object.assign({ id: k }, claims[k])).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)).slice(0, 8);
    const claimsHtml = lastClaims.length ? lastClaims.map((c) => '<div class="mini-row"><span>' + esc(c.placement) + '<br><small class="muted">' + esc(fmtTime(c.timestamp)) + '</small></span><b>+' + esc(c.amount) + '</b></div>').join('') : '<p class="muted">কোনো Monetag রিওয়ার্ড নেই</p>';

    const wdObj = u.wd || {}, wdList = Object.keys(wdObj).map((k) => wdObj[k]).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)).slice(0, 10);
    const wdHtml = wdList.length ? wdList.map((w) => '<div class="mini-row"><span>' + esc(w.method) + ' · ' + esc(w.account) + '<br><small class="muted">' + esc(fmtTime(w.timestamp)) + '</small></span><span><b>' + esc(w.amount) + '</b> <span class="pill ' + (w.status === 'pending' ? 'pill-pending' : (w.status === 'approved' ? 'pill-on' : 'pill-off')) + '">' + esc(w.status) + '</span></span></div>').join('') : '<p class="muted">কোনো উইথড্র নেই</p>';

    const raw = {};
    Object.keys(u).forEach((k) => {
      if (k === 'monetagClaims') raw[k] = '(' + claimIds.length + ' টি এন্ট্রি)';
      else if (k === 'wd') raw[k] = '(' + Object.keys(wdObj).length + ' টি এন্ট্রি)';
      else raw[k] = u[k];
    });

    const known = ['name', 'email', 'balance', 'totalEarned', 'banned', 'lastClaimAt', 'lastBonusAt', 'referrals', 'referredBy', 'createdAt', 'monetagClaims', 'monetagAdCounts', 'wd'];
    const extra = Object.keys(u).filter((k) => known.indexOf(k) < 0 && typeof u[k] !== 'object').map((k) => '<div class="k">' + esc(k) + '</div><div class="v">' + esc(u[k]) + '</div>').join('');

    $('userModalBody').innerHTML =
      '<div class="modal-head"><h3><i class="fas fa-user"></i> ' + esc(u.name || 'User') + ' <span class="pill ' + (u.banned ? 'pill-off' : 'pill-on') + '">' + (u.banned ? 'BANNED' : 'ACTIVE') + '</span></h3><button class="modal-x" onclick="closeUser()"><i class="fas fa-times"></i></button></div>' +

      '<div class="sec">ডিটেইলস</div><div class="kv">' +
      '<div class="k">UID</div><div class="v">' + esc(uid) + '</div>' +
      '<div class="k">Email</div><div class="v">' + esc(u.email) + '</div>' +
      '<div class="k">Balance</div><div class="v">' + esc(money(u.balance)) + '</div>' +
      '<div class="k">Total Earned</div><div class="v">' + esc(money(u.totalEarned)) + '</div>' +
      '<div class="k">Referrals</div><div class="v" id="ud-refs">লোড হচ্ছে...</div>' +
      '<div class="k">Referred By</div><div class="v">' + esc(u.referredBy || '—') + '</div>' +
      '<div class="k">Joined</div><div class="v">' + esc(fmtTime(u.createdAt)) + '</div>' +
      '<div class="k">Last Claim</div><div class="v">' + esc(fmtTime(u.lastClaimAt)) + '</div>' +
      '<div class="k">Last Bonus</div><div class="v">' + esc(fmtTime(u.lastBonusAt)) + '</div>' +
      '<div class="k">Telegram ID</div><div class="v" id="ud-tg">লোড হচ্ছে...</div>' +
      '<div class="k">Device</div><div class="v" id="ud-dev">লোড হচ্ছে...</div>' +
      extra + '</div>' +

      '<div class="sec">আজকের বিজ্ঞাপন (' + esc(date) + ')</div>' + slotsHtml +
      '<div class="sec">সর্বশেষ Monetag রিওয়ার্ড (মোট ' + claimIds.length + ')</div>' + claimsHtml +
      '<div class="sec">উইথড্র হিস্ট্রি</div>' + wdHtml +

      '<div class="sec"><i class="fas fa-pen"></i> কাস্টমাইজ / এডিট</div>' +
      '<div class="form-group"><label>নাম</label><input type="text" id="ud-name" maxlength="40" value="' + esc(u.name || '') + '"></div>' +
      '<div class="form-group"><label>Balance</label><input type="number" step="0.01" id="ud-balance" value="' + esc(rawN(u.balance)) + '"></div>' +
      '<div class="form-group"><label>Total Earned</label><input type="number" step="0.01" id="ud-total" value="' + esc(rawN(u.totalEarned)) + '"></div>' +
      '<div class="form-group"><label class="check"><input type="checkbox" id="ud-banned"' + (u.banned ? ' checked' : '') + '> Banned</label></div>' +
      '<button class="btn" onclick="saveUserEdit()"><i class="fas fa-save"></i> Save Changes</button>' +

      '<div class="sec">দ্রুত ব্যালেন্স যোগ / বিয়োগ</div>' +
      '<div class="adj"><input type="number" step="0.01" id="ud-adj" placeholder="পরিমাণ"><button class="btn btn-green btn-small" onclick="adjustBalance(1)">+ Add</button><button class="btn btn-red btn-small" onclick="adjustBalance(-1)">− Cut</button></div>' +

      '<div class="sec">অন্যান্য</div>' +
      '<button class="btn btn-gray" style="margin-bottom:8px" onclick="noticeUser()"><i class="fas fa-bell"></i> এই ইউজারকে নোটিশ পাঠান</button>' +
      '<button class="btn btn-gray" onclick="resetBonus()"><i class="fas fa-rotate-left"></i> Daily Bonus রিসেট</button>' +

      '<div class="sec">সব ফিল্ড (Raw)</div><div class="raw">' + esc(JSON.stringify(raw, null, 2)) + '</div>';

    $('userModal').classList.add('open');

    db.ref('referrals/' + uid).once('value').then((s) => {
      if (currentUid === uid && $('ud-refs')) $('ud-refs').textContent = String(s.numChildren());
    }).catch(() => { if (currentUid === uid && $('ud-refs')) $('ud-refs').textContent = 'পড়া যায়নি'; });

    db.ref('deviceOf/' + uid).once('value').then((s) => {
      const dev = s.val(); if (!dev) { if (currentUid === uid && $('ud-dev')) $('ud-dev').textContent = 'তথ্য নেই (পুরোনো অ্যাপ)'; return null; }
      return db.ref('deviceAccounts/' + dev).once('value').then((a) => {
        if (currentUid !== uid || !$('ud-dev')) return;
        const ids = Object.keys(a.val() || {}), others = ids.filter((x) => x !== uid);
        const el = $('ud-dev'); el.textContent = '';
        const b = document.createElement('b'); b.textContent = ids.length + ' অ্যাকাউন্ট'; b.style.color = ids.length > 1 ? '#d63031' : '#00875f'; el.appendChild(b);
        if (others.length) {
          const d = document.createElement('div'); d.style.cssText = 'font-size:.75rem;margin-top:4px'; d.textContent = '⚠ একই ডিভাইসে আরও: ' + others.map((x) => (users[x] && users[x].name) || x.slice(0, 8)).join(', ');
          el.appendChild(d);
        }
      });
    }).catch(() => { if (currentUid === uid && $('ud-dev')) $('ud-dev').textContent = 'পড়া যায়নি'; });

    db.ref('telegramLinksByUid/' + uid).once('value').then((s) => {
      if (currentUid === uid && $('ud-tg')) $('ud-tg').textContent = s.val() ? String(s.val()) : 'লিংক করা নেই';
    }).catch(() => { if (currentUid === uid && $('ud-tg')) $('ud-tg').textContent = 'পড়া যায়নি'; });
  };

  async function mirrorLeaderboard(uid, ban, name, balance, referrals) {
    if (ban) { await db.ref('leaderboard/' + uid).remove(); return; }
    const lb = await db.ref('leaderboard/' + uid).once('value');
    if (lb.exists()) await db.ref('leaderboard/' + uid).update({ name: name, balance: balance });
    else { const rs = await db.ref('referrals/' + uid).once('value'); await db.ref('leaderboard/' + uid).set({ name: name, balance: balance, referrals: rs.numChildren() }); }
  }

  window.saveUserEdit = async function () {
    const uid = currentUid, u = users[uid]; if (!uid || !u) return;
    const name = $('ud-name').value.trim(), bal = Number($('ud-balance').value), tot = Number($('ud-total').value), ban = $('ud-banned').checked;
    if (!name) return toast('নাম দিন');
    if (isNaN(bal) || bal < 0 || isNaN(tot) || tot < 0) return toast('Balance/Earned সঠিক সংখ্যা দিন');
    if (!confirm('পরিবর্তনগুলো সেভ করবেন?')) return;
    try {
      await db.ref('users/' + uid).update({ name: name.slice(0, 40), totalEarned: r2(tot), banned: ban });
      const res = await db.ref('users/' + uid + '/balance').transaction(() => r2(bal));
      const nb = res.snapshot.val();
      const refs = typeof u.referrals === 'object' && u.referrals ? Object.keys(u.referrals).length : u.referrals;
      try { await mirrorLeaderboard(uid, ban, name.slice(0, 40), nb, refs); } catch (e) { /* leaderboard ঐচ্ছিক */ }
      toast('Saved!');
    } catch (e) { toast('Error: ' + e.code); }
  };

  window.adjustBalance = async function (sign) {
    const uid = currentUid, u = users[uid]; if (!uid || !u) return;
    const amt = Number($('ud-adj').value);
    if (!(amt > 0)) return toast('সঠিক পরিমাণ দিন');
    if (!confirm((sign > 0 ? 'যোগ' : 'বিয়োগ') + ' করবেন: ' + amt + ' ?')) return;
    try {
      const res = await db.ref('users/' + uid + '/balance').transaction((cur) => r2(Math.max(0, Number(cur || 0) + sign * amt)));
      const nb = res.snapshot.val();
      $('ud-balance').value = rawN(nb); $('ud-adj').value = '';
      try { const lb = await db.ref('leaderboard/' + uid).once('value'); if (lb.exists()) await db.ref('leaderboard/' + uid + '/balance').set(nb); } catch (e) { /* ঐচ্ছিক */ }
      toast('নতুন ব্যালেন্স: ' + money(nb));
    } catch (e) { toast('Error: ' + e.code); }
  };

  // ----- নোটিশ -----
  const NT = { welcome: 'Welcome', wrong: 'Wrong', bonus: 'Bonus' };
  window.noticeUser = function () {
    if (!currentUid) return;
    $('n-target').value = 'one'; $('n-uid').value = currentUid; toggleNTarget();
    closeUser(); switchTab('notices', document.getElementById('tabBtn-notices'));
    window.scrollTo(0, 0);
  };
  window.toggleNTarget = function () { $('n-uid-g').style.display = $('n-target').value === 'one' ? 'block' : 'none'; };
  window.sendNotice = async function () {
    const type = $('n-type').value, title = $('n-title').value.trim(), text = $('n-text').value.trim(), target = $('n-target').value;
    if (!NT[type]) return toast('ধরন বেছে নিন');
    if (!title || title.length > 60) return toast('শিরোনাম ১–৬০ অক্ষরের দিন');
    if (!text || text.length > 400) return toast('বার্তা ১–৪০০ অক্ষরের দিন');
    try {
      if (target === 'all') {
        if (!confirm('সব ইউজারকে এই নোটিশ পাঠাবেন?')) return;
        await db.ref('noticeAll').push({ type: type, title: title, text: text, createdAt: TS });
      } else {
        const uid = $('n-uid').value.trim();
        if (!uid) return toast('ইউজারের UID দিন');
        if (!users[uid] && !confirm('UID তালিকায় পাওয়া যায়নি (প্রথম ৩০০ জনের বাইরে হতে পারে)। তবুও পাঠাবেন?')) return;
        await db.ref('notices/' + uid).push({ type: type, title: title, text: text, createdAt: TS, read: false });
      }
      $('n-title').value = ''; $('n-text').value = ''; toast('নোটিশ পাঠানো হয়েছে');
    } catch (e) { toast('Error: ' + (e.code || e.message)); }
  };
  window.deleteNotice = async function (id) {
    if (!confirm('এই নোটিশ মুছবেন?')) return;
    try { await db.ref('noticeAll/' + id).remove(); toast('মুছে ফেলা হয়েছে'); } catch (e) { toast('Error: ' + e.code); }
  };
  window.saveWelcome = function () {
    const title = $('wn-title').value.trim().slice(0, 60), text = $('wn-text').value.trim().slice(0, 400), on_ = $('wn-on').checked;
    if (on_ && (!title || !text)) return toast('Welcome-এর শিরোনাম ও বার্তা দিন');
    db.ref('config/welcomeNotice').set({ enabled: on_, title: title, text: text }).then(() => toast('Saved!')).catch((e) => toast('Error: ' + e.code));
  };
  function renderNotices() {
    const el = $('noticeList'); if (!el) return;
    const ids = Object.keys(noticeAll).sort().reverse();
    el.textContent = '';
    if (!ids.length) { el.textContent = 'এখনও কোনো সবার-জন্য নোটিশ নেই'; return; }
    ids.forEach((id) => {
      const n = noticeAll[id], row = document.createElement('div'); row.className = 'n-row';
      const h = document.createElement('b'); h.textContent = '[' + (NT[n.type] || n.type) + '] ' + n.title;
      const p = document.createElement('div'); p.className = 'muted'; p.textContent = n.text;
      const t = document.createElement('div'); t.className = 'muted'; t.textContent = fmtTime(n.createdAt);
      const d = document.createElement('button'); d.className = 'btn btn-red btn-small'; d.textContent = 'Delete'; d.onclick = () => deleteNotice(id);
      row.appendChild(h); row.appendChild(p); row.appendChild(t); row.appendChild(d); el.appendChild(row);
    });
  }

  window.resetBonus = async function () {
    const uid = currentUid; if (!uid) return;
    if (!confirm('এই ইউজারের Daily Bonus রিসেট করবেন?')) return;
    try { await db.ref('users/' + uid + '/lastBonusAt').set(0); toast('Daily Bonus রিসেট হয়েছে'); } catch (e) { toast('Error: ' + e.code); }
  };
})();
