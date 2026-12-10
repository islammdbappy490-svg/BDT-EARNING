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
  let config = {}, users = {}, wds = {}, unsubs = [], me = null;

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
  window.logout = function () { unsubs.forEach((f) => f()); unsubs = []; auth.signOut(); };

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
  }
  const num = (id) => Number($(id).value);
  const maxClaim = () => Number(config.maxClaim || 0);

  // ----- General -----
  function fillSettings() {
    $('demoMode').checked = config.demoMode !== false;
    ['botUsername', 'currencySymbol', 'tutorialLink', 'supportLink', 'withdrawNotice'].forEach((k) => { if (document.activeElement !== $(k)) $(k).value = config[k] || ''; });
    ['maxClaim', 'dailyBonusAmount', 'refBonus', 'minWithdraw', 'dailyAdLimit', 'adReward'].forEach((k) => { if (document.activeElement !== $(k)) $(k).value = config[k] === undefined ? '' : config[k]; });
  }
  window.saveSettings = function () {
    const mc = num('maxClaim'), db_ = num('dailyBonusAmount'), rb = num('refBonus'), mw = num('minWithdraw');
    if ([mc, db_, rb, mw].some((x) => isNaN(x) || x < 0)) return toast('সংখ্যাগুলো সঠিক দিন');
    if (mc <= 0) return toast('Max Single Reward ০ এর বেশি হতে হবে');
    if (db_ > mc || rb > mc) return toast('Bonus/Referral Max Single Reward এর বেশি হতে পারবে না');
    if (mw <= 0) return toast('Minimum Withdraw ০ এর বেশি হতে হবে');
    db.ref('config').update({
      demoMode: $('demoMode').checked, botUsername: $('botUsername').value.trim().replace('@', ''), currencySymbol: $('currencySymbol').value.trim() || '৳',
      maxClaim: mc, dailyBonusAmount: db_, refBonus: rb, tutorialLink: $('tutorialLink').value.trim(), supportLink: $('supportLink').value.trim(),
      minWithdraw: mw, withdrawNotice: $('withdrawNotice').value
    }).then(() => toast('Saved!')).catch((e) => toast('Error: ' + e.code));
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
    const lim = num('dailyAdLimit'), rw = num('adReward');
    if (isNaN(lim) || lim < 0 || isNaN(rw) || rw < 0) return toast('সংখ্যা সঠিক দিন');
    if (rw > maxClaim()) return toast('Reward, Max Single Reward এর বেশি হতে পারবে না');
    const slots = {};
    for (let i = 0; i < 4; i++) slots[i] = { network: $('adNet_' + i).value, id: $('adId_' + i).value.trim() };
    db.ref('config').update({ dailyAdLimit: Math.floor(lim), adReward: rw, adSlots: slots }).then(() => toast('Saved!')).catch((e) => toast('Error: ' + e.code));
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
    d.innerHTML = '<div class="wd-head"><span style="color:#0984e3">' + esc(w.method) + '</span><span style="color:var(--primary)">' + esc(w.amount) + ' ' + esc(config.currencySymbol || '৳') + '</span></div>' +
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
      const res = await db.ref('users/' + w.userId + '/balance').transaction((cur) => r2((cur || 0) + Number(w.amount)));
      const nb = res.snapshot.val();
      const lb = await db.ref('leaderboard/' + w.userId).once('value');
      if (lb.exists()) await db.ref('leaderboard/' + w.userId + '/balance').set(nb);
      toast('Rejected & Refunded');
    } catch (e) { alert('স্ট্যাটাস Rejected হয়েছে কিন্তু রিফান্ড ব্যর্থ (' + e.code + '). UID: ' + w.userId + ', Amount: ' + w.amount + '. Users ট্যাব থেকে ব্যালেন্স যাচাই করুন।'); }
  }

  // ----- Users -----
  window.renderUsers = function () {
    const q = $('userSearch').value.trim().toLowerCase(), el = $('usersList'); el.innerHTML = '';
    const ids = Object.keys(users).filter((i) => !q || (users[i].name + ' ' + users[i].email + ' ' + i).toLowerCase().indexOf(q) >= 0);
    $('userCount').innerText = '(' + Object.keys(users).length + ')';
    if (!ids.length) { el.innerHTML = '<p class="muted">কোনো ইউজার নেই</p>'; return; }
    ids.forEach((i) => {
      const u = users[i], row = document.createElement('div'); row.className = 'row';
      const l = document.createElement('div'); l.style.minWidth = '0';
      l.innerHTML = '<b>' + esc(u.name) + '</b> <span class="pill ' + (u.banned ? 'pill-off' : 'pill-on') + '">' + (u.banned ? 'BANNED' : 'ACTIVE') + '</span><br><small class="muted" style="word-break:break-all">' + esc(u.email) + '</small><br><small>Balance: <b>' + esc(Number(u.balance).toFixed(2)) + '</b></small>';
      const b = document.createElement('button'); b.className = 'btn btn-small ' + (u.banned ? 'btn-green' : 'btn-red'); b.style.width = 'auto'; b.textContent = u.banned ? 'Unban' : 'Ban';
      b.onclick = () => setBan(i, u, !u.banned);
      row.appendChild(l); row.appendChild(b); el.appendChild(row);
    });
  };
  async function setBan(uid, u, ban) {
    if (!confirm((ban ? 'Ban' : 'Unban') + ' করবেন? ' + u.name)) return;
    const up = {}; up['users/' + uid + '/banned'] = ban;
    up['leaderboard/' + uid] = ban ? null : { name: u.name, balance: u.balance, referrals: 0 };
    try { await db.ref().update(up); toast(ban ? 'Banned' : 'Unbanned'); } catch (e) { toast('Error: ' + e.code); }
  }
})();
