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

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const authHeader = String(req.headers.authorization || '');
    const match = /^Bearer\s+(.+)$/i.exec(authHeader);
    if (!match) return res.status(401).json({ error: 'Authentication required' });
    const ymid = String((req.query || {}).ymid || '');
    if (!/^[A-Za-z0-9_.-]{8,180}$/.test(ymid)) return res.status(400).json({ error: 'Invalid ymid' });
    const fb = getAdmin();
    const decoded = await fb.auth().verifyIdToken(match[1]);
    const identity = /^tg_(\d+)_/.exec(ymid);
    if (!identity) return res.status(400).json({ error: 'Invalid ad identity' });
    const db = fb.database();
    const link = await db.ref('telegramLinks/' + identity[1]).once('value');
    if (!link.exists() || link.child('uid').val() !== decoded.uid) return res.status(403).json({ error: 'Claim does not belong to this account' });
    const reverse = await db.ref('telegramLinksByUid/' + decoded.uid).once('value');
    if (String(reverse.val() || '') !== identity[1]) return res.status(403).json({ error: 'Telegram link mismatch' });
    const snap = await db.ref('users/' + decoded.uid + '/monetagClaims/' + ymid).once('value');
    const claim = snap.val();
    if (!claim || claim.status !== 'granted') return res.status(404).json({ status: 'pending' });
    return res.status(200).json({ status: 'granted', amount: Number(claim.amount || 0), placement: claim.placement || '' });
  } catch (error) {
    console.error('Ad reward status error:', error.message);
    return res.status(401).json({ error: 'Unable to verify session' });
  }
};
