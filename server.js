const crypto = require('crypto');
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const jwt = require('jsonwebtoken');
const admin = require('firebase-admin');

const app = express();
const PORT = Number(process.env.PORT || 3000);
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false }));
const origins = (process.env.CORS_ORIGIN || '').split(',').map(s => s.trim()).filter(Boolean);
app.use(cors({ origin(origin, done) { done(null, !origin || !origins.length || origins.includes(origin)); } }));
app.use(express.json({ limit: '32kb' }));
app.use('/api', rateLimit({ windowMs: 15 * 60 * 1000, limit: 180, standardHeaders: 'draft-7', legacyHeaders: false }));

const userSchema = new mongoose.Schema({ firebaseUid: { type: String, unique: true, sparse: true }, email: { type: String, lowercase: true, trim: true }, phone: { type: String, sparse: true }, role: { type: String, enum: ['customer', 'seller'], default: 'customer' }, verified: { type: Boolean, default: false } }, { timestamps: true });
const productSchema = new mongoose.Schema({ name: { type: String, required: true }, description: String, price: { type: Number, required: true, min: 1 }, originalPrice: Number, category: { type: String, default: 'General' }, emoji: { type: String, default: '✦' }, stock: { type: Number, default: 50 }, active: { type: Boolean, default: true } }, { timestamps: true });
const cartSchema = new mongoose.Schema({ userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', unique: true }, items: [{ productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' }, quantity: { type: Number, min: 1, max: 20 } }] }, { timestamps: true });
const orderSchema = new mongoose.Schema({ userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }, items: [{ productId: mongoose.Schema.Types.ObjectId, name: String, price: Number, quantity: Number }], amount: { type: Number, required: true }, currency: { type: String, default: 'INR' }, status: { type: String, enum: ['created', 'cancelled'], default: 'created' } }, { timestamps: true });
const User = mongoose.model('User', userSchema);
const Product = mongoose.model('Product', productSchema);
const Cart = mongoose.model('Cart', cartSchema);
const Order = mongoose.model('Order', orderSchema);

const catalog = [
  { name: 'Nova AI Smartphone', description: 'Next-generation smartphone with intelligent features.', price: 29999, originalPrice: 34999, category: 'Mobiles', emoji: '📱' },
  { name: 'Pulse Wireless Headphones', description: 'Immersive audio, all-day comfort.', price: 2499, originalPrice: 3999, category: 'Electronics', emoji: '🎧' },
  { name: 'Vision Smart Watch', description: 'Your daily health and activity companion.', price: 4799, originalPrice: 6499, category: 'Electronics', emoji: '⌚' },
  { name: 'Velocity Running Shoes', description: 'Lightweight everyday performance shoes.', price: 1899, originalPrice: 2799, category: 'Fashion', emoji: '👟' }
];
let firebaseReady = false;
try {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (raw) { admin.initializeApp({ credential: admin.credential.cert(JSON.parse(raw)) }); firebaseReady = true; }
} catch (error) { console.error('Firebase Admin configuration error:', error.message); }
function db(req, res, next) { if (mongoose.connection.readyState !== 1) return res.status(503).json({ error: 'Database is unavailable.' }); next(); }
function mintToken(user) {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) throw new Error('JWT_SECRET must be at least 32 characters.');
  return jwt.sign({ sub: user.id, role: user.role }, process.env.JWT_SECRET, { expiresIn: '7d', issuer: 'sv-hub' });
}
async function auth(req, res, next) {
  try {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const data = jwt.verify(token, process.env.JWT_SECRET, { issuer: 'sv-hub' });
    req.user = await User.findById(data.sub).select('_id email role verified');
    if (!req.user) return res.status(401).json({ error: 'Account not found.' });
    next();
  } catch { res.status(401).json({ error: 'Sign in to continue.' }); }
}
app.get('/api/health', (req, res) => res.json({ ok: true, service: 'SV HUB API', database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected', firebase: firebaseReady ? 'configured' : 'not_configured' }));
app.post('/api/auth/firebase/session', db, async (req, res, next) => {
  try {
    if (!firebaseReady) return res.status(503).json({ error: 'Firebase Admin is not configured on the server.' });
    const idToken = String(req.body.idToken || '');
    if (!idToken || idToken.length > 10000) return res.status(400).json({ error: 'A Firebase sign-in token is required.' });
    const identity = await admin.auth().verifyIdToken(idToken, true);
    if (!identity.email || !identity.email_verified) return res.status(403).json({ error: 'Verify your email address with Firebase before continuing.' });
    const user = await User.findOneAndUpdate({ firebaseUid: identity.uid }, { $set: { email: identity.email.toLowerCase(), verified: true }, $setOnInsert: { role: 'customer' } }, { new: true, upsert: true, setDefaultsOnInsert: true });
    res.json({ token: mintToken(user), user: { id: user.id, email: user.email, role: user.role, verified: user.verified } });
  } catch (error) { next(error); }
});
app.get('/api/auth/me', db, auth, (req, res) => res.json({ user: req.user }));
app.get('/api/products', db, async (req, res, next) => {
  try {
    const filter = { active: true };
    if (req.query.q) filter.name = { $regex: String(req.query.q).slice(0, 60).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    if (req.query.category) filter.category = String(req.query.category).slice(0, 40);
    res.json({ products: await Product.find(filter).sort({ createdAt: -1 }).limit(40).lean() });
  } catch (error) { next(error); }
});
app.get('/api/cart', db, auth, async (req, res, next) => { try { res.json({ cart: await Cart.findOne({ userId: req.user.id }).populate('items.productId').lean() || { items: [] } }); } catch (e) { next(e); } });
app.post('/api/cart/items', db, auth, async (req, res, next) => {
  try {
    const { productId } = req.body; const quantity = Number(req.body.quantity || 1);
    if (!mongoose.isValidObjectId(productId) || !Number.isInteger(quantity) || quantity < 1 || quantity > 20) return res.status(400).json({ error: 'Invalid product or quantity.' });
    const product = await Product.findOne({ _id: productId, active: true });
    if (!product || product.stock < quantity) return res.status(400).json({ error: 'Product unavailable or insufficient stock.' });
    let cart = await Cart.findOne({ userId: req.user.id }); if (!cart) cart = new Cart({ userId: req.user.id, items: [] });
    const item = cart.items.find(row => row.productId.equals(product._id));
    if (item) item.quantity = Math.min(20, item.quantity + quantity); else cart.items.push({ productId, quantity });
    await cart.save(); res.status(201).json({ ok: true, count: cart.items.length });
  } catch (error) { next(error); }
});
app.delete('/api/cart/items/:productId', db, auth, async (req, res, next) => { try { await Cart.updateOne({ userId: req.user.id }, { $pull: { items: { productId: req.params.productId } } }); res.json({ ok: true }); } catch (e) { next(e); } });
app.post('/api/orders', db, auth, async (req, res, next) => {
  try {
    const cart = await Cart.findOne({ userId: req.user.id }).populate('items.productId');
    if (!cart || !cart.items.length) return res.status(400).json({ error: 'Your cart is empty.' });
    const items = []; let amount = 0;
    for (const row of cart.items) { const p = row.productId; if (!p || !p.active || p.stock < row.quantity) return res.status(409).json({ error: 'A cart item is unavailable or out of stock.' }); items.push({ productId: p._id, name: p.name, price: p.price, quantity: row.quantity }); amount += p.price * row.quantity; }
    const order = await Order.create({ userId: req.user.id, items, amount });
    res.status(201).json({ order: { id: order.id, amount, currency: 'INR', status: order.status }, message: 'Order created without payment. Online payments are not enabled yet.' });
  } catch (e) { next(e); }
});
app.get('/api/orders', db, auth, async (req, res, next) => { try { res.json({ orders: await Order.find({ userId: req.user.id }).sort({ createdAt: -1 }).limit(50).lean() }); } catch (e) { next(e); } });
app.post('/api/chat', async (req, res) => {
  const message = String(req.body.message || '').trim().slice(0, 1000);
  if (!message) return res.status(400).json({ error: 'Type a message.' });
  const q = message.toLowerCase(); let reply;
  if (/order|track|delivery/.test(q)) reply = 'For order tracking, sign in and open My orders. Order tracking will appear once shipping is connected.';
  else if (/return|refund/.test(q)) reply = 'Please contact SV HUB support with your order details. Refund and return policies are being prepared.';
  else if (/pay|payment|safe/.test(q)) reply = 'Online payments are not enabled yet. We will announce secure checkout when it is available.';
  else if (/seller|sell/.test(q)) reply = 'Use Sell on SV to get started. Seller onboarding is being prepared for the marketplace launch.';
  else if (/price|cheap|budget|recommend|product/.test(q)) { const products = await Product.find({ active: true }).sort({ price: 1 }).limit(3).lean(); reply = products.length ? `Here are a few products to explore: ${products.map(p => `${p.name} (₹${p.price.toLocaleString('en-IN')})`).join(', ')}.` : 'Our product catalog is being updated.'; }
  else reply = 'Hi! I’m SV, your shopping assistant. Ask me about products, orders, sellers, returns, or payment safety.';
  res.json({ reply });
});
app.use(express.static(__dirname, { dotfiles: 'deny', index: 'index.html' }));
app.use((req, res) => res.status(404).json({ error: 'Not found.' }));
app.use((error, req, res, next) => { console.error(error); res.status(500).json({ error: process.env.NODE_ENV === 'production' ? 'Something went wrong.' : error.message }); });
async function start() {
  if (process.env.NODE_ENV === 'production' && (!process.env.MONGODB_URI || !process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)) throw new Error('Set MONGODB_URI and a 32+ character JWT_SECRET.');
  if (process.env.MONGODB_URI) { await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 }); if (!await Product.countDocuments()) await Product.insertMany(catalog); console.info('MongoDB connected; catalog initialized when empty.'); }
  else console.warn('MONGODB_URI unset; database API endpoints will return 503.');
  app.listen(PORT, '0.0.0.0', () => console.info(`SV HUB listening on ${PORT}`));
}
start().catch(error => { console.error('Startup failed:', error.message); process.exit(1); });
