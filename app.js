/* BDT EARNING — User App (Demo Mode)
   Firebase Auth (Email/Password) + Realtime Database (ডেটাবেস Rules দিয়ে সুরক্ষিত) */
(function () {
  'use strict';

  // ---------- Config check ----------
  const cfg = window.BDT_FIREBASE_CONFIG || {};
  function fatal(msg) {
    const f = document.getElementById('fatal');
    f.innerHTML = msg; f.style.display = 'block';
    document.getElementById('loader').style.display = 'none';
  }
  if (!cfg.apiKey || cfg.apiKey.indexOf('PASTE_') === 0) {
    fatal('⚠️ firebase-config.js ফাইলে apiKey বসানো হয়নি।<br>Firebase Console → Project settings → Your apps → Web app থেকে apiKey কপি করে ফাইলে বসান।');
    return;
  }
  firebase.initializeApp(cfg);
  const auth = firebase.auth();
  const db = firebase.database();
  const TS = firebase.database.ServerValue.TIMESTAMP;

  const tg = window.Telegram && window.Telegram.WebApp;
  if (tg) { try { tg.ready(); tg.expand(); } catch (e) {} }
  const tgUser = tg && tg.initDataUnsafe && tg.initDataUnsafe.user ? tg.initDataUnsafe.user : null;

  // ---------- State ----------
  const S = {
    uid: null, user: null, config: {}, taskHistory: {}, adCounts: {}, refCount: 0,
    withdrawals: [], booted: false, unsubs: [], serverOffset: 0, busy: false,
    taskStart: {}, authMode: 'login', registering: false
  };
  const SIM_SECONDS = 5;
  const BONUS_INTERVAL = 72000000; // ২০ ঘণ্টা (Rules-এর সঙ্গে মিল রাখতে হবে)
  const COOLDOWN = 3200;           // Rules: ৩ সেকেন্ড

  // ---------- Helpers ----------
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const r2 = (n) => Math.round(Number(n) * 100) / 100;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const nowSrv = () => Date.now() + S.serverOffset;
  function todayStr() { const d = new Date(nowSrv() + 6 * 3600 * 1000); return d.toISOString().slice(0, 10); }
  // নিচের পপআপ: type = 'ok' | 'err' | 'info' (না দিলে বার্তা দেখে ঠিক করে)
  const TOAST_ICON = { ok: 'fa-circle-check', err: 'fa-circle-xmark', info: 'fa-circle-info' };
  function toast(msg, ms, type) {
    const t = $('toast');
    if (!type) type = /^(Verified|Demo|Claimed|Saved|Link Copied|Withdraw Request|রেফারেল বোনাস \+)/.test(msg) ? 'ok' : (/ব্যর্থ|ত্রুটি|নেই|নয়|বাতিল|বন্ধ|Closed|সীমা|যথেষ্ট|ভুল|পারবেন না/.test(msg) ? 'err' : 'info');
    t.className = 'toast ' + type;
    t.textContent = '';
    const ic = document.createElement('i'); ic.className = 'fas ' + TOAST_ICON[type];
    const tx = document.createElement('span'); tx.textContent = msg;
    t.appendChild(ic); t.appendChild(tx);
    void t.offsetWidth; t.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms || 3000);
  }
  const cfgNum = (k, d) => (S.config[k] === undefined || S.config[k] === null || isNaN(Number(S.config[k]))) ? d : Number(S.config[k]);
  // ---- কয়েন সিস্টেম: coinMode চালু হলে সব সংখ্যা কয়েনে ----
  const coinOn = () => S.config.coinMode === true;
  const coinRate = () => { const r = Number(S.config.coinRate); return r > 0 ? r : 0; };
  const migrating = () => !!(S.config.coinMigration && S.config.coinMigration.state === 'running');
  const sym = () => coinOn() ? (S.config.coinName || 'কয়েন') : (S.config.currencySymbol || '৳');
  const fmt = (n) => { n = Number(n) || 0; return coinOn() ? n.toLocaleString('en-US', { maximumFractionDigits: 2 }) : n.toFixed(2); };
  // ভাইব্রেশন: সফল = ছোট দুটি, ব্যর্থ/আগে বন্ধ = লম্বা দুটি (Telegram হ্যাপটিক, না থাকলে ফোনের ভাইব্রেট)
  function buzz(kind) {
    try { if (tg && tg.HapticFeedback && tg.HapticFeedback.notificationOccurred) { tg.HapticFeedback.notificationOccurred(kind === 'success' ? 'success' : 'error'); } } catch (e) { /* ignore */ }
    try { if (navigator.vibrate) navigator.vibrate(kind === 'success' ? [70, 40, 70] : [220, 90, 220]); } catch (e) { /* ignore */ }
  }
  // সংখ্যা মসৃণভাবে বদলায (শুধু বড় পরিবর্তনে; হালকা rAF)
  const numNow = {};
  function setNum(ids, val) {
    const to = Number(val) || 0, key = ids[0], from = numNow[key] === undefined ? to : numNow[key];
    numNow[key] = to;
    const put = (v) => ids.forEach((id) => { const el = $(id); if (el) el.innerText = fmt(v); });
    if (from === to || document.hidden) { put(to); return; }
    cancelAnimationFrame(setNum._r); const t0 = performance.now();
    const step = (t) => { const p = Math.min(1, (t - t0) / 600), e = 1 - Math.pow(1 - p, 3); put(from + (to - from) * e); if (p < 1) setNum._r = requestAnimationFrame(step); };
    setNum._r = requestAnimationFrame(step);
  }
  // কয়েনের সমমূল্য টাকা (দেখানোর জন্য)
  const takaOf = (c) => coinRate() ? (Number(c) / coinRate()).toLocaleString('en-US', { maximumFractionDigits: 2 }) : '';
  // পুরোনো (রূপান্তরের আগের) এন্ট্রি কি না
  const isLegacy = (ts) => coinOn() && S.config.coinMigration && Number(ts) > 0 && Number(ts) < Number(S.config.coinMigration.at || 0);
  function slots() { const a = S.config.adSlots || {}; return [0, 1, 2, 3].map((i) => a[i] || { network: 'none', id: '' }); }
  function methods() {
    const m = S.config.paymentMethods || {};
    return Object.keys(m).map((k) => ({ id: k, name: m[k].name, enabled: m[k].enabled === true })).filter((x) => x.enabled && x.name);
  }
  function friendlyErr(e) {
    const c = e && e.code ? e.code : '';
    const map = {
      'auth/invalid-email': 'ইমেইল সঠিক নয়।', 'auth/user-not-found': 'এই ইমেইলে অ্যাকাউন্ট নেই।',
      'auth/wrong-password': 'পাসওয়ার্ড ভুল।', 'auth/invalid-credential': 'ইমেইল বা পাসওয়ার্ড ভুল।',
      'auth/email-already-in-use': 'এই ইমেইল আগেই ব্যবহার হয়েছে।', 'auth/weak-password': 'পাসওয়ার্ড কমপক্ষে ৬ অক্ষর হতে হবে।',
      'auth/too-many-requests': 'অনেকবার চেষ্টা হয়েছে। কিছুক্ষণ পরে চেষ্টা করুন।', 'auth/network-request-failed': 'ইন্টারনেট সংযোগ পরীক্ষা করুন।',
      'auth/unauthorized-domain': 'এই ডোমেইন Firebase Authorized domains-এ যোগ করা হয়নি।',
      'auth/operation-not-allowed': 'Firebase-এ Email/Password চালু নেই।', 'auth/api-key-not-valid': 'apiKey ভুল।'
    };
    if (map[c]) return map[c];
    if (c === 'PERMISSION_DENIED' || (e && /permission_denied/i.test(e.message || ''))) return 'অনুমতি নেই (Rules) — একটু পরে আবার চেষ্টা করুন।';
    return (e && e.message) ? e.message : 'অজানা সমস্যা';
  }

  // ---------- Tabs ----------
  // নেভিগেশন: Withdraw/Leaderboard পেজ খুললে নিচের বারে Profile জ্বলে
  const NAV_OF = { home: 'home', tasks: 'tasks', referral: 'referral', profile: 'profile', withdraw: 'profile', leaderboard: 'profile', notices: 'profile' };
  window.switchTab = function (tabId) {
    const page = $('page-' + tabId); if (!page) return;
    document.querySelectorAll('.page-section.active').forEach((p) => p.classList.remove('active'));
    document.querySelectorAll('.nav-item').forEach((n) => n.classList.toggle('active', n.getAttribute('data-nav') === NAV_OF[tabId]));
    page.classList.add('active'); window.scrollTo(0, 0);
    if (tabId === 'leaderboard') loadLeaderboard();
    if (tg && tg.HapticFeedback) { try { tg.HapticFeedback.impactOccurred('light'); } catch (e) {} }
  };
  // ট্যাব লুকালে অ্যানিমেশন থামে (ব্যাটারি/ল্যাগ বাঁচাতে)
  document.addEventListener('visibilitychange', () => document.body.classList.toggle('paused', document.hidden));

  // ---------- Auth UI ----------
  window.setAuthMode = function (m) {
    S.authMode = m;
    $('tabLogin').classList.toggle('active', m === 'login');
    $('tabReg').classList.toggle('active', m === 'register');
    $('g-name').style.display = m === 'register' ? 'block' : 'none';
    $('g-ref').style.display = m === 'register' ? 'block' : 'none';
    $('authBtn').innerText = m === 'register' ? 'রেজিস্ট্রেশন করুন' : 'লগইন করুন';
    $('a-pass').autocomplete = m === 'register' ? 'new-password' : 'current-password';
    $('authErr').innerText = '';
  };
  function getStartRef() {
    let r = null;
    try { r = tg && tg.initDataUnsafe && tg.initDataUnsafe.start_param; } catch (e) {}
    if (!r) { const p = new URLSearchParams(location.search); r = p.get('tgWebAppStartParam') || p.get('startapp') || p.get('ref'); }
    return r ? String(r).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) : '';
  }
  window.submitAuth = async function () {
    const email = $('a-email').value.trim(), pass = $('a-pass').value;
    const btn = $('authBtn'); $('authErr').innerText = '';
    if (!email || !pass) { $('authErr').innerText = 'ইমেইল ও পাসওয়ার্ড দিন।'; return; }
    btn.disabled = true;
    try {
      if (S.authMode === 'login') {
        await auth.signInWithEmailAndPassword(email, pass);
      } else {
        const name = ($('a-name').value.trim() || (tgUser && tgUser.first_name) || '').slice(0, 40);
        if (!name) { $('authErr').innerText = 'আপনার নাম দিন।'; btn.disabled = false; return; }
        const ref = $('a-ref').value.trim().replace(/[^A-Za-z0-9_-]/g, '');
        try { localStorage.setItem('bdt_ref_pending', ref); } catch (e) {}
        S.registering = true;
        const cred = await auth.createUserWithEmailAndPassword(email, pass);
        await cred.user.updateProfile({ displayName: name });
        S.registering = false;
        await boot(cred.user);
      }
    } catch (e) {
      S.registering = false;
      $('authErr').innerText = friendlyErr(e);
    }
    btn.disabled = false;
  };
  window.forgotPassword = async function () {
    const email = $('a-email').value.trim();
    if (!email) { $('authErr').innerText = 'আগে ইমেইল লিখুন।'; return; }
    try { await auth.sendPasswordResetEmail(email); $('authErr').style.color = '#00b894'; $('authErr').innerText = 'পাসওয়ার্ড রিসেট লিংক পাঠানো হয়েছে।'; }
    catch (e) { $('authErr').style.color = ''; $('authErr').innerText = friendlyErr(e); }
  };
  window.doLogout = async function () { teardown(); await auth.signOut(); };
  function showAuth() {
    $('loader').style.display = 'none'; $('app').style.display = 'none';
    $('authScreen').classList.add('show');
    const r = getStartRef(); if (r && !$('a-ref').value) { $('a-ref').value = r; setAuthMode('register'); }
  }

  // ---------- ডিভাইস (ফেক রেফার আটকাতে) ----------
  const DEV_RE = /^[A-Za-z0-9_-]{16,64}$/;
  function getDeviceId() {
    let id = '';
    try { id = localStorage.getItem('bdt_dev') || ''; } catch (e) {}
    if (!DEV_RE.test(id)) { const m = document.cookie.match(/(?:^|; )bdt_dev=([A-Za-z0-9_-]{16,64})/); id = m ? m[1] : ''; }
    if (!DEV_RE.test(id)) {
      const a = new Uint8Array(18);
      if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(a); else for (let i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256);
      id = 'd' + Array.from(a, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 30);
    }
    try { localStorage.setItem('bdt_dev', id); } catch (e) {}
    try { document.cookie = 'bdt_dev=' + id + ';max-age=63072000;path=/;SameSite=Lax'; } catch (e) {}
    return id;
  }
  // এই ডিভাইসের প্রথম অ্যাকাউন্টই মালিক। true = মালিক (রেফারেল গণ্য হবে)
  async function claimDevice(uid) {
    const dev = getDeviceId(); let owner = false;
    try { await db.ref('deviceOwners/' + dev).set(uid); owner = true; } catch (e) { owner = false; }
    try {
      const cur = await db.ref('deviceOf/' + uid).once('value');
      if (cur.val() !== dev) { await db.ref('deviceOf/' + uid).set(dev); }
      await db.ref('deviceAccounts/' + dev + '/' + uid).set(Date.now());
    } catch (e) { console.warn('device log', e.code || e.message); }
    return { dev: dev, owner: owner };
  }

  // ---------- Profile creation ----------
  async function ensureProfile(fbUser) {
    const uid = fbUser.uid;
    const snap = await db.ref('users/' + uid).once('value');
    if (snap.exists()) { claimDevice(uid).catch(() => {}); return; }
    let ref = '';
    try { ref = localStorage.getItem('bdt_ref_pending') || ''; } catch (e) {}
    if (!ref) ref = getStartRef();
    let refUid = 'none';
    if (ref && ref !== uid) {
      // Rules অনুযায়ী অন্য ইউজারের node পড়া যায় না; তাই leaderboard থেকে অস্তিত্ব যাচাই
      const ls = await db.ref('leaderboard/' + ref).once('value').catch(() => null);
      if (ls && ls.exists()) refUid = ref;
    }
    const dv = await claimDevice(uid);
    if (refUid !== 'none' && !dv.owner) { refUid = 'none'; S.refBlocked = true; } // একই ডিভাইসে আগে অ্যাকাউন্ট আছে → রেফারেল নয়
    const name = (fbUser.displayName || (tgUser && tgUser.first_name) || 'User').slice(0, 40);
    const up = {};
    up['users/' + uid] = { name: name, email: fbUser.email || '', balance: 0, totalEarned: 0, banned: false, createdAt: TS, referredBy: refUid, lastClaimAt: 0, lastBonusAt: 0 };
    up['leaderboard/' + uid] = { name: name, balance: 0, referrals: 0 };
    if (refUid !== 'none') up['referrals/' + refUid + '/' + uid] = { bonus: cfgNum('refBonus', 0), claimed: false, createdAt: TS, dev: dv.dev };
    try {
      await db.ref().update(up);
    } catch (e) {
      if (refUid !== 'none') { // রেফারেল ব্যর্থ হলে রেফারেল ছাড়াই অ্যাকাউন্ট তৈরি
        delete up['referrals/' + refUid + '/' + uid];
        up['users/' + uid].referredBy = 'none';
        await db.ref().update(up);
      } else throw e;
    }
    try { localStorage.removeItem('bdt_ref_pending'); } catch (e) {}
  }

  // ---------- Boot ----------
  function teardown() {
    S.unsubs.forEach((f) => { try { f(); } catch (e) {} }); S.unsubs = [];
    S.booted = false; S.user = null; S.uid = null;
  }
  function listen(path, cb) {
    const r = db.ref(path); const h = r.on('value', cb, (err) => console.warn('listen ' + path, err.code));
    S.unsubs.push(() => r.off('value', h));
  }
  async function boot(fbUser) {
    teardown();
    S.uid = fbUser.uid;
    $('authScreen').classList.remove('show');
    $('loader').style.display = 'flex';
    try {
      db.ref('.info/serverTimeOffset').on('value', (s) => { S.serverOffset = s.val() || 0; });
      const cs = await db.ref('config').once('value');
      S.config = cs.val() || {};
      await ensureProfile(fbUser);
      await linkTelegramAccount(fbUser);
      const lb = await db.ref('leaderboard/' + S.uid).once('value');
      const us = await db.ref('users/' + S.uid).once('value');
      if (!lb.exists() && us.exists() && us.val().banned === false) {
        await db.ref('leaderboard/' + S.uid).set({ name: us.val().name, balance: us.val().balance, referrals: 0 });
      }
      // Telegram প্রোফাইল ছবির লিংক leaderboard-এ সেভ (ব্যর্থ হলেও অ্যাপ চলবে)
      try {
        const pu = tgUser && tgUser.photo_url;
        if (pu && pu.indexOf('https://t.me/i/userpic/') === 0 && pu.length <= 300 && us.exists() && us.val().banned === false) {
          const cur = await db.ref('leaderboard/' + S.uid + '/photo').once('value');
          if (cur.val() !== pu) await db.ref('leaderboard/' + S.uid + '/photo').set(pu);
        }
      } catch (pe) { console.warn('photo sync', pe.code || pe.message); }
    } catch (e) {
      console.error(e);
      fatal('⚠️ ডেটা লোড করা যায়নি: ' + esc(friendlyErr(e)) + '<br><br>Database Rules ও config ঠিকভাবে বসানো হয়েছে কি না দেখুন।<br><br><button class="btn-main" onclick="doLogout().then(()=>location.reload())">লগআউট</button>');
      return;
    }
    listen('config', (s) => { S.config = s.val() || {}; if (S.booted) { renderAll(); pumpNotices(); } });
    // নোটিশ: ব্যক্তিগত + সবার-জন্য
    S.nPriv = {}; S.nAll = {};
    listen('notices/' + S.uid, (s) => { S.nPriv = s.val() || {}; renderNoticeList(); pumpNotices(); });
    { const q = db.ref('noticeAll').limitToLast(10); const h = q.on('value', (s) => { S.nAll = s.val() || {}; renderNoticeList(); pumpNotices(); }, (e) => console.warn('noticeAll', e.code)); S.unsubs.push(() => q.off('value', h)); }
    listen('taskHistory/' + S.uid, (s) => { S.taskHistory = s.val() || {}; if (S.booted) renderTasks(); });
    listen('adCounts/' + S.uid + '/' + todayStr(), (s) => { S.adCounts = s.val() || {}; if (S.booted) renderAds(); });
    listen('referrals/' + S.uid, (s) => {
      const v = s.val() || {}; S.refData = v; S.refCount = Object.keys(v).length;
      if (S.booted) { $('u-ref').innerText = S.refCount; $('u-ref2').innerText = S.refCount; }
      processReferralClaims(v);
      syncLeaderboardRefs(v);
    });
    listen('users/' + S.uid, (s) => {
      if (!s.exists()) return;
      const firstUser = !S.user, prevBal = S.user ? Number(S.user.balance) : null;
      S.user = s.val();
      if (!firstUser && prevBal !== null && Number(S.user.balance) > prevBal) buzz('success');
      if (firstUser && S.refData) { processReferralClaims(S.refData); syncLeaderboardRefs(S.refData); }
      const wv = S.user.wd || {};
      S.withdrawals = Object.keys(wv).map((k) => Object.assign({ id: k }, wv[k])).sort((x, y) => y.timestamp - x.timestamp).slice(0, 15);
      $('bannedBox').classList.toggle('show', S.user.banned === true);
      renderAll();
      if (!S.booted) {
        S.booted = true;
        $('loader').style.display = 'none'; $('app').style.display = 'block';
        if (S.refBlocked) { S.refBlocked = false; toast('এই ডিভাইসে আগে থেকেই অ্যাকাউন্ট আছে, তাই রেফারেল গণ্য হয়নি।', 6000, 'info'); }
        renderNoticeList(); pumpNotices();
        if (canClaimBonus() && !S.user.banned) showBonus();
      }
    });
  }

  // ---------- Rendering ----------
  function renderAll() {
    if (!S.user) return;
    const u = S.user;
    $('u-name').innerText = u.name; $('u-id').innerText = 'ID: ' + S.uid.slice(0, 8);
    $('u-name2').innerText = u.name; $('u-id2').innerText = 'ID: ' + S.uid.slice(0, 8);
    if (tgUser && tgUser.photo_url) { $('u-img').src = tgUser.photo_url; $('u-img2').src = tgUser.photo_url; }
    setNum(['u-bal', 'u-bal2', 'u-bal3'], u.balance);
    $('u-earn').innerText = fmt(u.totalEarned);
    $('u-ref').innerText = S.refCount; $('u-ref2').innerText = S.refCount;
    document.querySelectorAll('.currency').forEach((el) => { el.innerText = sym(); });
    $('ref-link-text').innerText = getRefLink(); $('ref-code').innerText = S.uid;
    $('ref-bonus-txt').innerText = fmt(cfgNum('refBonus', 0)) + ' ' + sym();
    $('bonusAmt').innerText = fmt(cfgNum('dailyBonusAmount', 0));
    $('wd-notice').innerText = S.config.withdrawNotice || ('Minimum withdraw: ' + fmt(cfgNum('minWithdraw', 10)) + ' ' + sym());
    updateWdHint();
    const sel = $('wd-method'), cur = sel.value; sel.innerHTML = '';
    const first = document.createElement('option'); first.value = ''; first.textContent = 'Select Method'; sel.appendChild(first);
    methods().forEach((m) => { const o = document.createElement('option'); o.value = m.name; o.textContent = m.name; if (m.name === cur) o.selected = true; sel.appendChild(o); });
    renderAds(); renderTasks(); renderHistory();
  }
  function renderAds() {
    const el = $('ad-area'); if (!el) return; el.innerHTML = '';
    const sl = slots(), limit = cfgNum('dailyAdLimit', 0), reward = cfgNum('adReward', 0);
    const demo = S.config.demoMode !== false;
    for (let i = 0; i < 4; i++) {
      const slot = sl[i], done = Number(S.adCounts[i] || 0), max = done >= limit;
      const configured = demo || (slot.network && slot.network !== 'none');
      const cls = !configured ? 'not-set disabled' : (max ? 'disabled' : '');
      const extra = ['slot-1', 'slot-2', 'slot-3', 'slot-4'][i], icon = ['fa-play', 'fa-circle-play', 'fa-bolt', 'fa-gem'][i];
      const d = document.createElement('div');
      d.className = 'ad-card ' + extra + ' ' + cls;
      if (configured && !max) d.onclick = () => watchAd(i);
      d.innerHTML = '<div class="ad-inner"><i class="fas ' + icon + '"></i><h4>Ad Slot ' + (i + 1) + '</h4>' +
        '<div class="reward-pill"><i class="fas fa-coins"></i> +' + esc(fmt(reward)) + ' ' + esc(sym()) + '</div>' +
        '<div class="progress-pill">' + (configured ? done + '/' + limit + ' Watched' : 'Not Configured') + '</div></div>';
      el.appendChild(d);
    }
  }
  function renderTasks() {
    const el = $('task-area'); if (!el) return; el.innerHTML = '';
    const tasks = S.config.webTasks || {}; let any = false; let waiting = false;
    Object.keys(tasks).forEach((k) => {
      if (S.taskHistory[k]) return;
      any = true; const t = tasks[k];
      const started = S.taskStart[k]; let label = 'Start', cls = 'btn-start', disabled = false, click = () => runTask(k);
      if (started) {
        const left = Math.ceil(15 - (Date.now() - started) / 1000);
        if (left > 0) { label = left + 's'; cls = 'btn-wait'; disabled = true; waiting = true; }
        else { label = 'Claim'; cls = 'btn-claim'; click = () => claimTask(k); }
      }
      const row = document.createElement('div'); row.className = 'task-item';
      const left = document.createElement('div'); left.className = 'task-left';
      const img = document.createElement('img'); img.className = 'task-icon'; img.src = /^https:\/\//.test(t.icon || '') ? t.icon : 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=='; img.onerror = () => { img.style.visibility = 'hidden'; };
      const info = document.createElement('div'); info.className = 'task-info';
      const h = document.createElement('h4'); h.textContent = t.name; const sm = document.createElement('small'); sm.textContent = '+' + fmt(t.reward) + ' ' + sym();
      info.appendChild(h); info.appendChild(sm); left.appendChild(img); left.appendChild(info);
      const b = document.createElement('button'); b.className = 'btn-act ' + cls; b.textContent = label; b.disabled = disabled; b.onclick = click;
      row.appendChild(left); row.appendChild(b); el.appendChild(row);
    });
    if (!any) el.innerHTML = '<div style="color:#999;text-align:center;font-weight:600;font-size:.85rem">এখন কোনো টাস্ক নেই</div>';
    clearTimeout(renderTasks._t); if (waiting) renderTasks._t = setTimeout(renderTasks, 1000);
  }
  function renderHistory() {
    const el = $('wd-history'); if (!el) return;
    if (!S.withdrawals.length) { el.innerHTML = '<div style="color:#999;font-size:.85rem">কোনো রিকোয়েস্ট নেই</div>'; return; }
    el.innerHTML = '';
    S.withdrawals.forEach((w) => {
      const r = document.createElement('div'); r.className = 'hist-row';
      const l = document.createElement('span'); l.textContent = (isLegacy(w.timestamp) ? (w.amount + ' ' + (S.config.currencySymbol || '৳')) : (fmt(w.amount) + ' ' + sym())) + ' · ' + w.method;
      const s = document.createElement('span'); s.className = 'st st-' + w.status; s.textContent = ({ pending: 'Pending', approved: 'Approved', rejected: 'Rejected' })[w.status] || w.status;
      r.appendChild(l); r.appendChild(s); el.appendChild(r);
    });
  }

  // ---------- Earning (একটাই পথ; Rules এখানে সীমা বসায়) ----------
  function cooldownLeft() { const last = S.user ? Number(S.user.lastClaimAt || 0) : 0; return Math.max(0, COOLDOWN - (nowSrv() - last)); }
  async function earn(amount, extra) {
    if (!S.user || S.user.banned) throw new Error('অ্যাকাউন্ট নিষিদ্ধ');
    if (migrating()) throw new Error('সিস্টেম আপডেট হচ্ছে, কিছুক্ষণ পরে চেষ্টা করুন');
    const wait = cooldownLeft(); if (wait > 0) await sleep(wait + 100);
    amount = r2(amount);
    const maxClaim = cfgNum('maxClaim', 50);
    if (amount > maxClaim) throw new Error('রিওয়ার্ড সর্বোচ্চ সীমার (' + maxClaim + ') বেশি — অ্যাডমিনকে জানান।');
    const nb = r2(Number(S.user.balance) + amount), ne = r2(Number(S.user.totalEarned) + amount);
    const up = Object.assign({}, extra || {});
    up['users/' + S.uid + '/balance'] = nb;
    up['users/' + S.uid + '/totalEarned'] = ne;
    up['users/' + S.uid + '/lastClaimAt'] = TS;
    up['leaderboard/' + S.uid + '/balance'] = nb;
    await db.ref().update(up);
  }
  async function withLock(fn) {
    if (S.busy) { toast('একটু অপেক্ষা করুন…'); return; }
    S.busy = true;
    try { await fn(); } finally { S.busy = false; }
  }

  // ---------- Ads ----------
  function simulateAd() {
    return new Promise((resolve) => {
      let n = SIM_SECONDS; $('adSimCount').innerText = n; $('adSim').classList.add('show');
      const iv = setInterval(() => { n--; $('adSimCount').innerText = n; if (n <= 0) { clearInterval(iv); $('adSim').classList.remove('show'); resolve(); } }, 1000);
    });
  }
  const loadedScripts = {};
  function loadScript(src, attrs) {
    if (loadedScripts[src]) return loadedScripts[src];
    loadedScripts[src] = new Promise((res, rej) => {
      const s = document.createElement('script'); s.src = src; Object.assign(s.dataset, attrs || {});
      s.onload = res; s.onerror = () => rej(new Error('Ad script failed')); document.body.appendChild(s);
    });
    return loadedScripts[src];
  }
  function makeAdYmid() {
    if (!tgUser || !tgUser.id) throw new Error('বাস্তব বিজ্ঞাপনের রিওয়ার্ডের জন্য Telegram Mini App থেকে লগইন করুন');
    const random = (window.crypto && crypto.randomUUID) ? crypto.randomUUID().replace(/-/g, '') : Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
    return 'tg_' + String(tgUser.id) + '_' + Date.now() + '_' + random;
  }
  // ইনস্ট্যান্ট রিওয়ার্ড (ক্লায়েন্ট-সাইড; Rules-এর maxClaim/৩ সেকেন্ড সীমা প্রযোজ্য)
  async function instantReward(requestVar) {
    const m = /^ad_slot_([0-3])$/.exec(requestVar), extra = {};
    if (m) {
      const i = Number(m[1]), limit = cfgNum('dailyAdLimit', 0), done = Number(S.adCounts[i] || 0);
      if (done >= limit) throw new Error('আজকের লিমিট শেষ');
      extra['adCounts/' + S.uid + '/' + todayStr() + '/' + i] = done + 1;
      const amt = cfgNum('adReward', 0); await earn(amt, extra); return { amount: amt };
    }
    if (requestVar === 'daily_bonus') {
      if (!canClaimBonus()) throw new Error('বোনাস এখন নেওয়া যাবে না');
      extra['users/' + S.uid + '/lastBonusAt'] = TS;
      const amt = cfgNum('dailyBonusAmount', 0); await earn(amt, extra); return { amount: amt };
    }
    throw new Error('অজানা প্লেসমেন্ট');
  }
  async function showVerifiedMonetagAd(slot, requestVar) {
    if (!slot || slot.network !== 'monetag' || !/^\d+$/.test(String(slot.id || ''))) throw new Error('এই Ad Slot-এ Monetag Main Zone ID সেট করা নেই');
    const fn = window['show_' + String(slot.id)];
    if (typeof fn !== 'function') throw new Error('Monetag SDK লোড হয়নি — index.html-এ একটি SDK script রাখুন');
    const ymid = makeAdYmid();
    const t0 = Date.now();
    const instant = S.config.adRewardMode === 'instant';
    let result = null, adErr = null;
    try { result = await fn({ ymid: ymid, requestVar: requestVar }); } catch (e) { adErr = e; }
    const minSec = cfgNum('minAdSeconds', 15);
    const watched = (Date.now() - t0) / 1000;
    if (instant) {
      // ইনস্ট্যান্ট মোড: ন্যূনতম সময় দেখে ব্যাক দিলেই সাথে সাথে রিওয়ার্ড (Monetag valued-এর অপেক্ষা নেই)
      if (watched < minSec) throw new Error('বিজ্ঞাপন ' + minSec + ' সেকেন্ডের আগে বন্ধ করেছেন, তাই রিওয়ার্ড নেই');
      return instantReward(requestVar);
    }
    if (adErr) throw adErr;
    if (watched < minSec) throw new Error('বিজ্ঞাপন ' + minSec + ' সেকেন্ডের আগে বন্ধ করেছেন, তাই রিওয়ার্ড নেই');
    if (!result || result.reward_event_type !== 'valued') throw new Error('বিজ্ঞাপনটি Monetag-এর কাছে valued হয়নি; রিওয়ার্ড দেওয়া হবে না');
    const user = auth.currentUser;
    if (!user) throw new Error('লগইন সেশন পাওয়া যায়নি');
    const token = await user.getIdToken();
    // Monetag postback ও SDK callback আলাদা সময়ে আসতে পারে; ব্যালেন্স কেবল postback endpoint-ই যোগ করে।
    toast('রিওয়ার্ড যাচাই হচ্ছে…', 40000, 'info');
    for (let attempt = 0; attempt < 24; attempt++) {
      const response = await fetch('/api/ad-reward-status?ymid=' + encodeURIComponent(ymid), {
        headers: { Authorization: 'Bearer ' + token }, cache: 'no-store'
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok && data.status === 'granted') return data;
      if (!response.ok && response.status !== 404) throw new Error(data.error || 'রিওয়ার্ড যাচাই করা যায়নি');
      await sleep(1500);
    }
    const late = new Error('রিওয়ার্ড যাচাই হতে একটু সময় লাগছে। কয়েন কিছুক্ষণের মধ্যেই ব্যালেন্সে যোগ হবে।'); late.soft = true; throw late;
  }
  async function playNetworkAd(slot, requestVar) {
    if (slot.network === 'monetag') return showVerifiedMonetagAd(slot, requestVar);
    throw new Error('বাস্তব রিওয়ার্ডের জন্য Monetag slot ব্যবহার করুন');
  }
  window.watchAd = function (i) {
    withLock(async () => {
      const slot = slots()[i], limit = cfgNum('dailyAdLimit', 0), done = Number(S.adCounts[i] || 0);
      if (done >= limit) return toast('আজকের লিমিট শেষ');
      try {
        toast('Loading Ad...');
        if (S.config.demoMode !== false) {
          await simulateAd();
          const extra = {}; extra['adCounts/' + S.uid + '/' + todayStr() + '/' + i] = done + 1;
          await earn(cfgNum('adReward', 0), extra);
          toast('Demo Success! +' + cfgNum('adReward', 0));
        } else {
          const claim = await playNetworkAd(slot, 'ad_slot_' + i);
          toast('Verified! +' + Number(claim.amount || cfgNum('adReward', 0)));
        }
      } catch (e) { console.warn('watchAd error', e); if (!e.soft) buzz('error'); toast(e.message === 'Ad Closed' ? 'Ad Closed!' : friendlyErr(e), 7000, e.soft ? 'info' : 'err'); }
    });
  };

  // ---------- নোটিশ ----------
  const NOTICE_META = { welcome: { ic: 'fa-face-smile-beam', cls: 'n-welcome', label: 'Welcome' }, wrong: { ic: 'fa-triangle-exclamation', cls: 'n-wrong', label: 'সতর্কতা' }, bonus: { ic: 'fa-gift', cls: 'n-bonus', label: 'Bonus' } };
  const lsGet = (k) => { try { return JSON.parse(localStorage.getItem(k) || '[]'); } catch (e) { return []; } };
  const lsAdd = (k, v) => { try { const a = lsGet(k); if (a.indexOf(v) < 0) a.push(v); localStorage.setItem(k, JSON.stringify(a.slice(-60))); } catch (e) {} };
  // সব নোটিশ একসাথে (নতুন আগে)
  function allNotices() {
    const out = [], dis = lsGet('bdt_nd_' + S.uid), since = S.user ? Number(S.user.createdAt || 0) : 0;
    Object.keys(S.nPriv || {}).forEach((id) => { const n = S.nPriv[id]; if (n && n.type) out.push({ key: 'p:' + id, id: id, scope: 'p', n: n, unread: n.read !== true }); });
    Object.keys(S.nAll || {}).forEach((id) => { const n = S.nAll[id]; if (n && n.type && Number(n.createdAt) >= since) out.push({ key: 'a:' + id, id: id, scope: 'a', n: n, unread: dis.indexOf(id) < 0 }); });
    const wn = S.config.welcomeNotice;
    if (wn && wn.enabled === true && wn.title && wn.text && S.user) out.push({ key: 'w:', id: 'w', scope: 'w', n: { type: 'welcome', title: wn.title, text: wn.text, createdAt: since }, unread: lsGet('bdt_wel').indexOf(S.uid) < 0 });
    return out.sort((x, y) => Number(y.n.createdAt || 0) - Number(x.n.createdAt || 0));
  }
  let curNotice = null;
  function pumpNotices() {
    if (!S.user || S.user.banned || curNotice || !S.booted) return;
    if ($('bonusOverlay').classList.contains('show')) return;
    const q = allNotices().filter((x) => x.unread).reverse()[0]; // সবচেয়ে পুরোনো অপঠিত আগে
    if (!q) return;
    curNotice = q; const meta = NOTICE_META[q.n.type] || NOTICE_META.welcome;
    $('noticeCard').className = 'notice-card ' + meta.cls;
    $('noticeIc').innerHTML = '<i class="fas ' + meta.ic + '"></i>';
    $('noticeTag').textContent = meta.label;
    $('noticeTitle').textContent = q.n.title; $('noticeText').textContent = q.n.text;
    $('noticeOverlay').classList.add('show');
    buzz(q.n.type === 'wrong' ? 'error' : 'success');
  }
  window.dismissNotice = function () {
    const q = curNotice; if (!q) return;
    $('noticeOverlay').classList.remove('show'); curNotice = null;
    try {
      if (q.scope === 'p') db.ref('notices/' + S.uid + '/' + q.id + '/read').set(true).catch(() => {});
      else if (q.scope === 'a') lsAdd('bdt_nd_' + S.uid, q.id);
      else lsAdd('bdt_wel', S.uid);
    } catch (e) {}
    if (q.scope !== 'p') { renderNoticeList(); }
    setTimeout(pumpNotices, 350);
  };
  function renderNoticeList() {
    const el = $('notice-list'); if (!el) return;
    const list = allNotices(), unread = list.filter((x) => x.unread).length;
    const dot = $('bell-dot'); if (dot) dot.style.display = unread ? 'block' : 'none';
    const bd = $('notice-badge'); if (bd) { bd.textContent = unread || ''; bd.style.display = unread ? 'inline-block' : 'none'; }
    el.textContent = '';
    if (!list.length) { const e = document.createElement('div'); e.className = 'empty'; e.textContent = 'কোনো নোটিশ নেই'; el.appendChild(e); return; }
    list.slice(0, 40).forEach((x) => {
      const meta = NOTICE_META[x.n.type] || NOTICE_META.welcome;
      const row = document.createElement('div'); row.className = 'n-item ' + meta.cls + (x.unread ? ' unread' : '');
      const ic = document.createElement('span'); ic.className = 'n-ic'; ic.innerHTML = '<i class="fas ' + meta.ic + '"></i>';
      const body = document.createElement('div'); body.className = 'n-body';
      const h = document.createElement('b'); h.textContent = x.n.title;
      const p = document.createElement('p'); p.textContent = x.n.text;
      const t = document.createElement('small'); t.textContent = Number(x.n.createdAt) > 0 ? new Date(Number(x.n.createdAt)).toLocaleString() : '';
      body.appendChild(h); body.appendChild(p); body.appendChild(t); row.appendChild(ic); row.appendChild(body); el.appendChild(row);
    });
  }

  // ---------- Tasks ----------
  window.runTask = function (id) {
    const t = (S.config.webTasks || {})[id]; if (!t || !/^https:\/\//.test(t.url || '')) return toast('লিংক সঠিক নয়');
    if (tg && tg.openLink) tg.openLink(t.url); else window.open(t.url, '_blank', 'noopener');
    S.taskStart[id] = Date.now(); renderTasks();
  };
  window.claimTask = function (id) {
    withLock(async () => {
      const t = (S.config.webTasks || {})[id]; if (!t) return;
      try {
        const extra = {}; extra['taskHistory/' + S.uid + '/' + id] = true;
        await earn(Number(t.reward), extra); delete S.taskStart[id]; toast('Claimed Successfully!');
      } catch (e) { toast(friendlyErr(e)); }
    });
  };

  // ---------- Daily bonus ----------
  function canClaimBonus() {
    if (!S.user) return false;
    return cfgNum('dailyBonusAmount', 0) > 0 && (nowSrv() - Number(S.user.lastBonusAt || 0)) >= BONUS_INTERVAL;
  }
  window.showBonus = function () {
    if (!canClaimBonus()) return toast('আজকের বোনাস আগেই নেওয়া হয়েছে!');
    $('bonusOverlay').classList.add('show'); $('app').classList.add('blurred');
  };
  window.hideBonus = function () { $('bonusOverlay').classList.remove('show'); $('app').classList.remove('blurred'); setTimeout(pumpNotices, 400); };
  window.claimDailyBonus = function () {
    if (S.busy) return;
    const btn = $('btnClaimBonus'), cancel = $('btnCancelBonus'), sub = $('bonusSubText');
    withLock(async () => {
      btn.disabled = true; cancel.disabled = true;
      try {
        if (!canClaimBonus()) throw new Error('বোনাস এখন নেওয়া যাবে না');
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Loading Ad...';
        if (S.config.demoMode !== false) {
          await simulateAd();
          btn.innerHTML = '<i class="fas fa-check"></i> Claiming...';
          const amt = cfgNum('dailyBonusAmount', 0), extra = {};
          extra['users/' + S.uid + '/lastBonusAt'] = TS;
          await earn(amt, extra);
          hideBonus(); toast('Demo Bonus Claimed! +' + amt);
        } else {
          const real = slots().find((s) => s.network === 'monetag' && /^\d+$/.test(String(s.id || '')));
          if (!real) throw new Error('Daily bonus-এর জন্য Monetag Main Zone ID সেট করুন');
          btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Verifying...';
          const claim = await playNetworkAd(real, 'daily_bonus');
          hideBonus(); toast('Verified Bonus! +' + Number(claim.amount || cfgNum('dailyBonusAmount', 0)));
        }
      } catch (e) {
        if (!e.soft) buzz('error');
        toast(e.message === 'Ad Closed' ? 'অ্যাডটি সম্পূর্ণ দেখেননি, বোনাস বাতিল।' : friendlyErr(e), 6000, e.soft ? 'info' : 'err');
        sub.innerText = 'অ্যাড না দেখলে বা কেটে দিলে বোনাস বাতিল হবে। আবার চেষ্টা করুন।';
      } finally {
        btn.disabled = false; cancel.disabled = false; btn.innerHTML = '<i class="fas fa-play-circle"></i> Watch Ad & Claim';
      }
    });
  };

  // ---------- Referral ----------
  let claimingRefs = false;
  async function processReferralClaims(v) {
    if (claimingRefs || !S.user || S.user.banned) return;
    const pending = Object.keys(v).filter((k) => v[k] && v[k].claimed === false);
    if (!pending.length) return;
    claimingRefs = true;
    try {
      for (const k of pending) {
        while (S.busy) await sleep(300);
        S.busy = true;
        try {
        const wait = cooldownLeft(); if (wait > 0) await sleep(wait + 100);
        let bonus = r2(Number(v[k].bonus) || 0);
        // কয়েন চালুর আগের (টাকার) রেফারেল বোনাস হলে রেট দিয়ে কয়েনে রূপান্তর
        if (isLegacy(v[k].createdAt) && coinRate()) bonus = r2(bonus * Number(S.config.coinMigration.rate || coinRate()));
        const lbSnap = await db.ref('leaderboard/' + S.uid + '/referrals').once('value');
        const extra = {};
        extra['referrals/' + S.uid + '/' + k + '/claimed'] = true;
        extra['leaderboard/' + S.uid + '/referrals'] = Number(lbSnap.val() || 0) + 1;
        await earn(bonus, extra);
        toast('রেফারেল বোনাস +' + bonus);
        } finally { S.busy = false; }
        await sleep(300);
      }
    } catch (e) { console.warn('referral claim', e); toast('রেফারেল বোনাস ত্রুটি: ' + (e.code || e.message), 9000); }
    claimingRefs = false;
  }
  // leaderboard-এর রেফারেল সংখ্যা আসল (claimed) সংখ্যার চেয়ে কম হলে ধাপে ধাপে ঠিক করে (Rules: প্রতি লেখায় সর্বোচ্চ +1)
  let syncingLb = false;
  async function syncLeaderboardRefs(v) {
    if (syncingLb || !S.user || S.user.banned) return;
    const claimed = Object.keys(v).filter((k) => v[k] && v[k].claimed === true).length;
    syncingLb = true;
    try {
      const ref = db.ref('leaderboard/' + S.uid + '/referrals');
      let cur = Number((await ref.once('value')).val() || 0), guard = 0;
      while (cur < claimed && guard++ < 50) { cur += 1; await ref.set(cur); await sleep(150); }
    } catch (e) { console.warn('leaderboard referral sync', e.code || e.message); }
    syncingLb = false;
  }
  function getRefLink() {
    const bot = (S.config.botUsername || '').replace('@', '').trim();
    if (!bot) return location.origin + '/?ref=' + S.uid;
    // 'main' = BotFather Main Mini App (t.me/বোট?startapp=), নাহলে short name 'app'
    return S.config.refLinkStyle === 'main' ? 'https://t.me/' + bot + '?startapp=' + S.uid : 'https://t.me/' + bot + '/app?startapp=' + S.uid;
  }
  window.copyLink = function () { try { navigator.clipboard.writeText(getRefLink()); toast('Link Copied!'); } catch (e) { toast('কপি করা যায়নি'); } };
  window.shareLink = function () {
    const url = 'https://t.me/share/url?url=' + encodeURIComponent(getRefLink()) + '&text=' + encodeURIComponent('Join Now!');
    if (tg && tg.openTelegramLink) tg.openTelegramLink(url); else window.open(url, '_blank', 'noopener');
  };
  window.openTutorial = function () { const l = S.config.tutorialLink; if (/^https?:\/\//.test(l || '')) window.open(l, '_blank', 'noopener'); else toast('No tutorial available'); };
  window.openSupport = function () { const l = S.config.supportLink; if (/^https?:\/\//.test(l || '')) { if (tg && tg.openTelegramLink && /t\.me/.test(l)) tg.openTelegramLink(l); else window.open(l, '_blank', 'noopener'); } else toast('Support link নেই'); };

  // ---------- Withdraw (একটি atomic update) ----------
  function updateWdHint() {
    const h = $('wd-hint'); if (!h) return;
    const a = Number(($('wd-amount') || {}).value) || 0;
    h.textContent = (coinOn() && coinRate()) ? ('রেট: ' + coinRate().toLocaleString('en-US') + ' ' + sym() + ' = ১ ' + (S.config.currencySymbol || '৳') + (a > 0 ? '  •  ≈ ' + takaOf(a) + ' ' + (S.config.currencySymbol || '৳') : '')) : '';
  }
  document.addEventListener('input', (e) => { if (e.target && e.target.id === 'wd-amount') updateWdHint(); });
  window.requestWithdraw = function () {
    const method = $('wd-method').value, account = $('wd-account').value.trim().replace(/\s|-/g, ''), amount = r2($('wd-amount').value);
    const minWd = cfgNum('minWithdraw', 10);
    if (!method || !account || !amount) return toast('সব ঘর পূরণ করুন');
    if (/bkash|nagad/i.test(method) && !/^01[3-9][0-9]{8}$/.test(account)) return toast('সঠিক ১১ ডিজিটের মোবাইল নম্বর দিন');
    if (account.length < 5 || account.length > 30) return toast('অ্যাকাউন্ট নম্বর সঠিক নয়');
    if (migrating()) return toast('সিস্টেম আপডেট হচ্ছে, কিছুক্ষণ পরে চেষ্টা করুন');
    if (amount < minWd) return toast('সর্বনিম্ন ' + fmt(minWd) + ' ' + sym());
    if (amount > S.user.balance) return toast('ব্যালেন্স যথেষ্ট নয়');
    withLock(async () => {
      const btn = $('wd-btn'); btn.disabled = true;
      try {
        const id = db.ref('users/' + S.uid + '/wd').push().key;
        const nb = r2(Number(S.user.balance) - amount), up = {};
        up['users/' + S.uid + '/wd/' + id] = { userName: S.user.name, method: method, account: account, amount: amount, status: 'pending', timestamp: TS };
        up['users/' + S.uid + '/balance'] = nb;
        up['leaderboard/' + S.uid + '/balance'] = nb;
        await db.ref().update(up);
        $('wd-account').value = ''; $('wd-amount').value = '';
        toast('Withdraw Request Sent!'); updateWdHint();
      } catch (e) { toast(friendlyErr(e)); }
      btn.disabled = false;
    });
  };

  // ---------- Leaderboard ----------
  async function loadLeaderboard() {
    let snap;
    try { snap = await db.ref('leaderboard').orderByChild('balance').limitToLast(10).once('value'); } catch (e) { return toast(friendlyErr(e)); }
    const users = []; snap.forEach((c) => { const v = c.val(); if (v.balance > 0) users.push(v); });
    users.reverse();
    const pod = { 0: '', 1: '', 2: '' }; let list = '';
    const avColors = ['#6c5ce7', '#00b894', '#e17055', '#0984e3', '#d63031', '#e84393', '#f0932b', '#00cec9'];
    const TG_PIC = 'https://t.me/i/userpic/';
    // আসল Telegram ছবি (থাকলে) অক্ষরের উপরে বসে; লোড না হলে ছবিটি সরে গিয়ে নামের অক্ষর দেখায়
    const avatar = (u, kind) => {
      const nm = String(u.name || 'User').trim() || 'User';
      const photo = (typeof u.photo === 'string' && u.photo.indexOf(TG_PIC) === 0 && u.photo.length <= 300)
        ? '<img src="' + esc(u.photo) + '" referrerpolicy="no-referrer" alt="" style="position:absolute;left:0;top:0;width:100%;height:100%;object-fit:cover;border-radius:50%" onerror="this.remove()">' : '';
      const ch = (Array.from(nm)[0] || 'U').toUpperCase();
      let h = 0; Array.from(nm).forEach((c) => { h = (h * 31 + c.charCodeAt(0)) >>> 0; });
      const base = 'position:relative;overflow:hidden;background:' + avColors[h % avColors.length] + ';color:#fff;display:flex;align-items:center;justify-content:center;font-weight:800;';
      if (kind === 'pod') return '<div class="podium-img" style="' + base + 'font-size:28px">' + esc(ch) + photo + '</div>';
      return '<div style="' + base + 'width:36px;height:36px;border-radius:50%;font-size:16px;flex:none">' + esc(ch) + photo + '</div>';
    };
    users.forEach((u, i) => {
      const name = esc(String(u.name || 'User').slice(0, 10)), bal = fmt(u.balance || 0), refs = Number(u.referrals || 0);
      const stats = '<div class="rank-stats-col"><div class="rank-badge badge-bal">' + bal + ' ' + esc(sym()) + '</div><div class="rank-badge badge-ref"><i class="fas fa-users"></i> ' + refs + ' Refs</div></div>';
      if (i < 3) pod[i] = '<div class="podium-item rank-' + (i + 1) + '"><i class="fas fa-crown crown"></i>' + avatar(u, 'pod') + '<div class="rank-name">' + name + '</div>' + stats + '</div>';
      else list += '<div class="leader-row"><div class="leader-left"><div class="rank-num">#' + (i + 1) + '</div>' + avatar(u, 'list') + '<span>' + name + '</span></div><div class="leader-right-stats"><span class="leader-right-bal">' + bal + ' ' + esc(sym()) + '</span><span class="leader-right-ref"><i class="fas fa-users"></i> ' + refs + ' Refs</span></div></div>';
    });
    $('podium-area').innerHTML = pod[1] + pod[0] + pod[2]; $('leader-list-area').innerHTML = list;
  }

  // ---------- Link Telegram to the existing Email/Password account ----------
  async function linkTelegramAccount(fbUser) {
    if (!tg || !tg.initData) return;
    const token = await fbUser.getIdToken();
    const response = await fetch('/api/link-telegram', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ initData: tg.initData }), cache: 'no-store'
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Telegram account link failed');
  }

  // ---------- Start ----------
  auth.onAuthStateChanged((u) => {
    if (S.registering) return;
    if (u) boot(u);
    else {
      teardown();
      showAuth();
    }
  });
})();
