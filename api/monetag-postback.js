const admin = require('firebase-admin');

function getAdmin() {
  if (admin.apps.length) return admin;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error('Firebase Admin credentials are not configured');
  const serviceAccount = JSON.parse(raw);
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
    databaseURL: process.env.FIREBASE_DATABASE_URL || 'https://bdt-earning-e46cd-default-rtdb.firebaseio.com'
  });
  return admin;
}

function skip(res, reason, q) {
  console.log('Monetag postback skipped:', reason, JSON.stringify({
    zone_id: q.zone_id, event_type: q.event_type, reward_event_type: q.reward_event_type,
    request_var: q.request_var, telegram_id: q.telegram_id, ymid: String(q.ymid || '').slice(0, 30)
  }));
  return res.status(200).send(reason);
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') return res.status(405).send('Method not allowed');
  try {
    const q = req.query || {};
    console.log('Monetag postback hit', JSON.stringify({ zone_id: q.zone_id, event_type: q.event_type, reward_event_type: q.reward_event_type, request_var: q.request_var, telegram_id: q.telegram_id, secret_ok: q.secret === process.env.MONETAG_POSTBACK_SECRET }));
    const secret = process.env.MONETAG_POSTBACK_SECRET;
    const expectedZone = String(process.env.MONETAG_ZONE_ID || '12463113');
    if (!secret || typeof q.secret !== 'string' || q.secret !== secret) { console.log('Monetag postback: secret mismatch or missing'); return res.status(403).send('Forbidden'); }
    if (String(q.zone_id || '') !== expectedZone) return skip(res, 'Ignored: zone', q);
    if (String(q.event_type || '') !== 'impression' || String(q.reward_event_type || '') !== 'valued') return skip(res, 'Ignored: not a valued impression', q);

    const ymid = String(q.ymid || '');
    const telegramId = String(q.telegram_id || '');
    const requestVar = String(q.request_var || '');
    // '.' is not allowed in Firebase keys, so it is excluded here.
    if (!/^[A-Za-z0-9_-]{8,180}$/.test(ymid) || !/^\d{5,20}$/.test(telegramId)) return skip(res, 'Ignored: invalid identity', q);
    if (!ymid.startsWith('tg_' + telegramId + '_')) return skip(res, 'Ignored: identity mismatch', q);

    // ন্যূনতম দেখার সময়: ymid-এর ভেতরে অ্যাড শুরুর সময় আছে (tg_<id>_<সময়>_<random>)। আগে বন্ধ করলে রিওয়ার্ড নেই।
    const startedAt = Number(ymid.split('_')[2]);
    const nowMs = Date.now();
    if (!Number.isFinite(startedAt) || startedAt > nowMs + 60000 || nowMs - startedAt > 30 * 60 * 1000) return skip(res, 'Ignored: invalid ad start time', q);

    const slotMatch = /^ad_slot_([0-3])$/.exec(requestVar);
    const isDailyBonus = requestVar === 'daily_bonus';
    if (!slotMatch && !isDailyBonus) return skip(res, 'Ignored: unknown placement', q);

    const fb = getAdmin();
    const db = fb.database();
    const linkSnap = await db.ref('telegramLinks/' + telegramId).once('value');
    const uid = linkSnap.child('uid').val();
    if (typeof uid !== 'string' || !uid || uid.length > 128) return skip(res, 'Ignored: Telegram account is not linked', q);
    const reverseSnap = await db.ref('telegramLinksByUid/' + uid).once('value');
    if (String(reverseSnap.val() || '') !== telegramId) return skip(res, 'Ignored: link mismatch', q);
    const cfgSnap = await db.ref('config').once('value');
    const cfg = cfgSnap.val() || {};
    if (cfg.demoMode !== false) return skip(res, 'Ignored: demo mode', q);
    if (cfg.adRewardMode === 'instant') return skip(res, 'Ignored: instant reward mode (client grants)', q);

    const minSeconds = Math.max(0, Number(cfg.minAdSeconds == null ? 15 : cfg.minAdSeconds));
    if (nowMs - startedAt < minSeconds * 1000) return skip(res, 'Ignored: ad closed before ' + minSeconds + 's', q);

    const rewardKey = isDailyBonus ? 'dailyBonusAmount' : 'adReward';
    const amount = Math.round(Number(cfg[rewardKey] || 0) * 100) / 100;
    const maxClaim = Number(cfg.maxClaim == null ? 50 : cfg.maxClaim);
    if (!(amount > 0) || amount > maxClaim) return skip(res, 'Ignored: reward config', q);

    let slotIndex = null;
    if (slotMatch) {
      slotIndex = Number(slotMatch[1]);
      const slot = (cfg.adSlots || {})[slotIndex] || (cfg.adSlots || {})[String(slotIndex)];
      if (!slot || slot.network !== 'monetag' || String(slot.id) !== expectedZone) return skip(res, 'Ignored: slot config', q);
    } else {
      const slots = cfg.adSlots || {};
      const configured = Object.keys(slots).some((k) => slots[k] && slots[k].network === 'monetag' && String(slots[k].id) === expectedZone);
      if (!configured) return skip(res, 'Ignored: bonus slot config', q);
    }

    const now = Date.now();
    const date = new Date(now + 6 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const userRef = db.ref('users/' + uid);
    let newUser = null;
    const tx = await userRef.transaction((user) => {
      // First run uses an empty local cache (null). Return it unchanged so
      // Firebase fetches the real server value and runs this function again.
      if (user === null) return user;
      if (user.banned === true) return; // genuine abort
      user.monetagClaims = user.monetagClaims || {};
      if (user.monetagClaims[ymid]) return;
      if (isDailyBonus) {
        const lastBonus = Number(user.lastBonusAt || 0);
        if (lastBonus && now - lastBonus < 20 * 60 * 60 * 1000) return;
        user.lastBonusAt = now;
      } else {
        user.monetagAdCounts = user.monetagAdCounts || {};
        user.monetagAdCounts[date] = user.monetagAdCounts[date] || {};
        const count = Number(user.monetagAdCounts[date][slotIndex] || 0);
        if (count >= Math.max(0, Number(cfg.dailyAdLimit || 0))) return;
        user.monetagAdCounts[date][slotIndex] = count + 1;
      }
      user.balance = Math.round((Number(user.balance || 0) + amount) * 100) / 100;
      user.totalEarned = Math.round((Number(user.totalEarned || 0) + amount) * 100) / 100;
      user.lastClaimAt = now;
      user.monetagClaims[ymid] = { status: 'granted', amount, placement: requestVar, timestamp: now };
      newUser = { name: user.name || 'User', balance: user.balance, totalEarned: user.totalEarned };
      return user;
    }, undefined, false);

    // A retry for an already-granted ymid is still allowed to repair leaderboard/count mirrors.
    const savedClaim = tx.snapshot.child('monetagClaims/' + ymid).val();
    if (!savedClaim || savedClaim.status !== 'granted') {
      return skip(res, 'OK: not eligible (banned, duplicate, limit or missing user)', q);
    }
    if (!newUser) newUser = {
      name: tx.snapshot.child('name').val() || 'User',
      balance: Number(tx.snapshot.child('balance').val() || 0)
    };
    const updates = {};
    updates['leaderboard/' + uid + '/name'] = newUser.name;
    updates['leaderboard/' + uid + '/balance'] = newUser.balance;
    if (slotIndex !== null) {
      const count = Number(tx.snapshot.child('monetagAdCounts/' + date + '/' + slotIndex).val() || 0);
      updates['adCounts/' + uid + '/' + date + '/' + slotIndex] = count;
    }
    await db.ref().update(updates);
    return res.status(200).send('OK');
  } catch (error) {
    console.error('Monetag postback error:', error.message, error.stack);
    return res.status(500).send('Server error');
  }
};
