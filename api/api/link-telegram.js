const crypto = require('crypto');
const admin = require('firebase-admin');

function getAdmin() {
  if (admin.apps.length) return admin;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error('Firebase Admin credentials are not configured');
  admin.initializeApp({
    credential: admin.credential.cert(JSON.parse(raw)),
    databaseURL: process.env.FIREBASE_DATABASE_URL || 'https://bdt-earning-e46cd-default-rtdb.firebaseio.com'
  });
  return admin;
}
function verifyInitData(initData, botToken) {
  if (typeof initData !== 'string' || !initData || initData.length > 10000) throw new Error('Telegram initData missing');
  const p = new URLSearchParams(initData);
  const hash = p.get('hash');
  const authDate = Number(p.get('auth_date'));
  const userRaw = p.get('user');
  if (!hash || !/^[a-f0-9]{64}$/i.test(hash) || !Number.isInteger(authDate) || !userRaw) throw new Error('Invalid Telegram initData');
  const now = Math.floor(Date.now() / 1000);
  if (authDate > now + 30 || now - authDate > 86400) throw new Error('Telegram session expired; reopen the Mini App');
  const check = [...p.entries()].filter(([k]) => k !== 'hash').sort(([a],[b]) => a.localeCompare(b)).map(([k,v]) => `${k}=${v}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = crypto.createHmac('sha256', secret).update(check).digest('hex');
  const a = Buffer.from(expected, 'hex'), b = Buffer.from(hash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a,b)) throw new Error('Telegram signature verification failed');
  const user = JSON.parse(userRaw);
  if (!user || !/^\d{5,20}$/.test(String(user.id))) throw new Error('Invalid Telegram user');
  return user;
}
module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const auth = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
    if (!auth) return res.status(401).json({ error: 'Firebase login required' });
    const botToken = process.env.TELEGRAM_BOT_TOKEN;
    if (!botToken) throw new Error('Telegram bot token is not configured');
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const fb = getAdmin();
    const decoded = await fb.auth().verifyIdToken(auth[1]);
    const firebaseUser = await fb.auth().getUser(decoded.uid);
    if (!(firebaseUser.providerData || []).some((p) => p.providerId === 'password')) {
      return res.status(403).json({ error: 'প্রথমে Email/Password অ্যাকাউন্টে লগইন করুন; Telegram-only session লিংক করা যাবে না' });
    }
    const tgUser = verifyInitData(body.initData, botToken);
    const telegramId = String(tgUser.id), uid = decoded.uid;
    if (!uid || uid.length > 128) return res.status(403).json({ error: 'Invalid Firebase account' });
    const db = fb.database();
    const profile = await db.ref('users/' + uid).once('value');
    if (!profile.exists()) return res.status(409).json({ error: 'Create your app profile before linking Telegram' });
    if (profile.child('banned').val() === true) return res.status(403).json({ error: 'Account is disabled' });
    const linkRef = db.ref('telegramLinks/' + telegramId);
    const tx = await linkRef.transaction((old) => {
      if (old && old.uid !== uid) return;
      return { uid, linkedAt: old && old.linkedAt ? old.linkedAt : Date.now() };
    }, undefined, false);
    if (!tx.committed || !tx.snapshot.exists() || tx.snapshot.child('uid').val() !== uid) {
      return res.status(409).json({ error: 'This Telegram account is already linked to another app account' });
    }
    await db.ref('telegramLinksByUid/' + uid).set(telegramId);
    return res.status(200).json({ linked: true, telegramId });
  } catch (e) {
    console.error('link-telegram:', e.message);
    return res.status(400).json({ error: e.message || 'Telegram linking failed' });
  }
};
