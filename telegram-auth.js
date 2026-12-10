const crypto = require('crypto');
const admin = require('firebase-admin');

function verifyTelegramInitData(initData, botToken) {
  if (typeof initData !== 'string' || !initData || initData.length > 10000) {
    throw new Error('Telegram initData পাওয়া যায়নি');
  }
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  const authDate = Number(params.get('auth_date'));
  const userRaw = params.get('user');
  if (!hash || !/^[a-f0-9]{64}$/i.test(hash) || !authDate || !userRaw) {
    throw new Error('Telegram login তথ্য অসম্পূর্ণ');
  }
  const now = Math.floor(Date.now() / 1000);
  if (authDate > now + 30 || now - authDate > 86400) {
    throw new Error('Telegram login session মেয়াদোত্তীর্ণ; Bot আবার খুলুন');
  }
  const dataCheckString = [...params.entries()]
    .filter(([key]) => key !== 'hash')
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(hash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new Error('Telegram signature যাচাই হয়নি');
  }
  let user;
  try { user = JSON.parse(userRaw); } catch (_) { throw new Error('Telegram user তথ্য সঠিক নয়'); }
  if (!user || !Number.isSafeInteger(Number(user.id))) throw new Error('Telegram user ID পাওয়া যায়নি');
  return user;
}

function getAdmin() {
  if (admin.apps.length) return admin;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error('Vercel-এ FIREBASE_SERVICE_ACCOUNT_JSON সেট করা হয়নি');
  let serviceAccount;
  try { serviceAccount = JSON.parse(raw); } catch (_) { throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON সঠিক JSON নয়'); }
  const databaseURL = process.env.FIREBASE_DATABASE_URL || 'https://bdt-earning-e46cd-default-rtdb.firebaseio.com';
  admin.initializeApp({ credential: admin.credential.cert(serviceAccount), databaseURL });
  return admin;
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const botToken = process.env.TELEGRAM_BOT_TOKEN;
    if (!botToken) throw new Error('Vercel-এ TELEGRAM_BOT_TOKEN সেট করা হয়নি');
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const user = verifyTelegramInitData(body.initData, botToken);
    const fb = getAdmin();
    const uid = `tg_${user.id}`;
    const customToken = await fb.auth().createCustomToken(uid, {
      telegram_id: String(user.id),
      auth_provider: 'telegram'
    });
    return res.status(200).json({ customToken, uid });
  } catch (error) {
    console.error('telegram-auth error:', error.message);
    return res.status(400).json({ error: error.message || 'Telegram authentication failed' });
  }
};
