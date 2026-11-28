const path = require('path');
const crypto = require('crypto');
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const Razorpay = require('razorpay');
const { GoogleGenerativeAI } = require('@google/generative-ai');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false }));
const allowedOrigins = (process.env.CORS_ORIGIN || '').split(',').map(x => x.trim()).filter(Boolean);
app.use(cors({ origin(origin, done) {
  if (!origin || !allowedOrigins.length || allowedOrigins.includes(origin)) return done(null, true);
  return done(new Error('Origin is not allowed by CORS'));
} }));
app.use(express.json({ limit: '32kb' }));

const apiLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 180, standardHeaders: 'draft-7', legacyHeaders: false });
app.use('/api', apiLimiter);
const otpLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, message: { error: 'Too many OTP attempts. Try again later.' }, standardHeaders: 'draft-7', legacyHeaders: false });

const userSchema = new mongoose.Schema({
  phone: { type: String, unique: true, required: true, index: true },
  role: { type: String, enum: ['customer', 'seller'], default: 'customer' },
  verified: { type: Boolean, default: false },
  otpHash: String,
  otpExpiresAt: Date,
  otpAttempts: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now }
});
const productSchema = new mongoose.Schema({
  name: { type: String, required: true }, description: String,
  price: { type: Number, required: true, min: 1 }, originalPrice: Number,
  category: { type: String, default: 'General' }, emoji: { type: String, default: '✦' },
  stock: { type: Number, default: 50 }, active: { type: Boolean, default: true }
}, { timestamps: true });
const cartSchema = new mongoose.Schema({ userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', unique: true }, items: [{ productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' }, quantity: { type: Number, min: 1, max: 20 } }] }, { timestamps: true });
const orderSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  items: [{ productId: mongoose.Schema.Types.ObjectId, name: String, price: Number, quantity: Number }],
  amount: { type: Number, required: true }, currency: { type: String, default: 'INR' },
  status: { type: String, enum: ['pending', 'paid', 'failed'], default: 'pending' },
  razorpayOrderId: String, razorpayPaymentId: String
}, { timestamps: true });
const User = mongoose.model('User', userSchema);
const Product = mongoose.model('Product', productSchema);
const Cart = mongoose.model('Cart', cartSchema);
const Order = mongoose.model('Order', orderSchema);

const demoProducts = [
  { name: 'Nova AI Smartphone', description: 'Next-generation smartphone with intelligent features.', price: 29999, originalPrice: 34999, category: 'Mobiles', emoji: '📱' },
  { name: 'Pulse Wireless Headphones', description: 'Immersive audio, all-day comfort.', price: 2499, originalPrice: 3999, category: 'Electronics', emoji: '🎧' },
  { name: 'Vision Smart Watch', description: 'Your daily health and activity companion.', price: 4799, originalPrice: 6499, category: 'Electronics', emoji: '⌚' },
  { name: 'Velocity Running Shoes', description: 'Lightweight everyday performance shoes.', price: 1899, originalPrice: 2799, category: 'Fashion', emoji: '👟' }
];

function requireDatabase(req, res, next) {
  if (mongoose.connection.readyState !== 1) return res.status(503).json({ error: 'Database is not connected yet. Check MONGODB_URI.' });
  next();
}
function signToken(user) {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) throw new Error('JWT_SECRET must be set to a random value of at least 32 characters.');
  return jwt.sign({ sub: user.id, role: user.role }, process.env.JWT_SECRET, { expiresIn: '7d', issuer: 'sv-hub' });
}
async function authenticate(req, res, next) {
  try {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!token) return res.status(401).json({ error: 'Sign in to continue.' });
    const payload = jwt.verify(token, process.env.JWT_SECRET, { issuer: 'sv-hub' });
    req.user = await User.findById(payload.sub).select('_id phone role verified');
    if (!req.user) return res.status(401).json({ error: 'Account not found.' });
    next();
  } catch { return res.status(401).json({ error: 'Your session expired. Please sign in again.' }); }
}
function normalizePhone(value) {
  const phone = String(value || '').replace(/[\s()-]/g, '');
  return /^\+[1-9]\d{9,14}$/.test(phone) ? phone : null;
}
function otpDigest(phone, otp) { return crypto.createHmac('sha256', process.env.OTP_SECRET || 'development-only-secret').update(`${phone}:${otp}`).digest('hex'); }
function safeEqual(a, b) {
  const x = Buffer.from(a || '', 'hex'); const y = Buffer.from(b || '', 'hex');
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}
async function sendOtp(phone, otp) {
  const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token, TWILIO_FROM_NUMBER: from } = process.env;
  if (sid && token && from) {
    const body = new URLSearchParams({ To: phone, From: from, Body: `Your SV HUB verification code is ${otp}. It expires in 5 minutes. Do not share it.` });
    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, { method: 'POST', headers: { Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body });
    if (!response.ok) throw new Error('SMS provider failed to send OTP.');
  } else if (!isProduction) {
    console.info(`[SV HUB DEV OTP] ${phone}: ${otp}`);
  } else {
    throw new Error('OTP delivery is not configured. Add Twilio credentials in Render environment variables.');
  }
}

app.get('/api/health', (req, res) => res.json({ ok: true, service: 'SV HUB API', database: mongoose.connection.readyState === 1 ? 'connected' : 'connecting', time: new Date().toISOString() }));
app.get('/api/products', requireDatabase, async (req, res, next) => {
  try {
    const filter = { active: true };
    if (req.query.q) filter.name = { $regex: String(req.query.q).slice(0, 60).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    if (req.query.category) filter.category = String(req.query.category).slice(0, 40);
    const products = await Product.find(filter).sort({ createdAt: -1 }).limit(40).lean();
    res.json({ products });
  } catch (error) { next(error); }
});

app.post('/api/auth/otp/request', requireDatabase, otpLimiter, async (req, res, next) => {
  try {
    const phone = normalizePhone(req.body.phone);
    if (!phone) return res.status(400).json({ error: 'Use an international phone number, for example +919876543210.' });
    const otp = String(crypto.randomInt(100000, 1000000));
    const user = await User.findOneAndUpdate({ phone }, { $set: { otpHash: otpDigest(phone, otp), otpExpiresAt: new Date(Date.now() + 5 * 60 * 1000), otpAttempts: 0 } }, { upsert: true, new: true, setDefaultsOnInsert: true });
    try { await sendOtp(phone, otp); } catch (error) { user.otpHash = undefined; user.otpExpiresAt = undefined; await user.save(); return res.status(503).json({ error: error.message }); }
    res.json({ ok: true, message: 'Verification code sent. It expires in 5 minutes.' });
  } catch (error) { next(error); }
});
app.post('/api/auth/otp/verify', requireDatabase, otpLimiter, async (req, res, next) => {
  try {
    const phone = normalizePhone(req.body.phone); const otp = String(req.body.otp || '');
    if (!phone || !/^\d{6}$/.test(otp)) return res.status(400).json({ error: 'Enter the valid phone number and six-digit code.' });
    const user = await User.findOne({ phone });
    if (!user || !user.otpHash || !user.otpExpiresAt || user.otpExpiresAt < new Date() || user.otpAttempts >= 5 || !safeEqual(user.otpHash, otpDigest(phone, otp))) {
      if (user) { user.otpAttempts += 1; await user.save(); }
      return res.status(401).json({ error: 'Code is invalid or expired. Request a new one.' });
    }
    user.verified = true; user.otpHash = undefined; user.otpExpiresAt = undefined; user.otpAttempts = 0; await user.save();
    res.json({ token: signToken(user), user: { id: user.id, phone: user.phone, role: user.role, verified: user.verified } });
  } catch (error) { next(error); }
});
app.get('/api/auth/me', requireDatabase, authenticate, (req, res) => res.json({ user: req.user }));

app.get('/api/cart', requireDatabase, authenticate, async (req, res, next) => {
  try { const cart = await Cart.findOne({ userId: req.user.id }).populate('items.productId').lean(); res.json({ cart: cart || { items: [] } }); } catch (error) { next(error); }
});
app.post('/api/cart/items', requireDatabase, authenticate, async (req, res, next) => {
  try {
    const { productId } = req.body; const quantity = Number(req.body.quantity || 1);
    if (!mongoose.isValidObjectId(productId) || !Number.isInteger(quantity) || quantity < 1 || quantity > 20) return res.status(400).json({ error: 'Choose a valid product and quantity (1–20).' });
    const product = await Product.findOne({ _id: productId, active: true });
    if (!product || product.stock < quantity) return res.status(400).json({ error: 'Product is unavailable or has insufficient stock.' });
    let cart = await Cart.findOne({ userId: req.user.id }); if (!cart) cart = new Cart({ userId: req.user.id, items: [] });
    const item = cart.items.find(x => x.productId.equals(product._id));
    if (item) item.quantity = Math.min(20, item.quantity + quantity); else cart.items.push({ productId: product._id, quantity });
    await cart.save(); res.status(201).json({ ok: true, items: cart.items.length });
  } catch (error) { next(error); }
});
app.delete('/api/cart/items/:productId', requireDatabase, authenticate, async (req, res, next) => {
  try { await Cart.updateOne({ userId: req.user.id }, { $pull: { items: { productId: req.params.productId } } }); res.json({ ok: true }); } catch (error) { next(error); }
});

app.post('/api/orders/checkout', requireDatabase, authenticate, async (req, res, next) => {
  try {
    if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) return res.status(503).json({ error: 'Razorpay is not configured. Add test API keys to the deployment environment.' });
    const cart = await Cart.findOne({ userId: req.user.id }).populate('items.productId');
    if (!cart || !cart.items.length) return res.status(400).json({ error: 'Your cart is empty.' });
    const items = []; let amount = 0;
    for (const item of cart.items) {
      const product = item.productId;
      if (!product || !product.active || product.stock < item.quantity) return res.status(409).json({ error: 'A cart item is unavailable or out of stock.' });
      items.push({ productId: product._id, name: product.name, price: product.price, quantity: item.quantity }); amount += product.price * item.quantity;
    }
    const order = await new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET }).orders.create({ amount: Math.round(amount * 100), currency: 'INR', receipt: `sv_${Date.now()}` });
    const saved = await Order.create({ userId: req.user.id, items, amount, razorpayOrderId: order.id });
    res.status(201).json({ orderId: order.id, internalOrderId: saved.id, amount: order.amount, currency: order.currency, keyId: process.env.RAZORPAY_KEY_ID });
  } catch (error) { next(error); }
});
app.post('/api/orders/verify-payment', requireDatabase, authenticate, async (req, res, next) => {
  try {
    const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = req.body;
    if (!orderId || !paymentId || !signature) return res.status(400).json({ error: 'Payment verification details are incomplete.' });
    const expected = crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET || '').update(`${orderId}|${paymentId}`).digest('hex');
    if (!safeEqual(expected, signature)) return res.status(400).json({ error: 'Payment signature verification failed.' });
    const order = await Order.findOne({ userId: req.user.id, razorpayOrderId: orderId });
    if (!order) return res.status(404).json({ error: 'Order not found.' });
    if (order.status !== 'paid') {
      order.status = 'paid'; order.razorpayPaymentId = paymentId; await order.save();
      for (const item of order.items) await Product.updateOne({ _id: item.productId, stock: { $gte: item.quantity } }, { $inc: { stock: -item.quantity } });
      await Cart.updateOne({ userId: req.user.id }, { $set: { items: [] } });
    }
    res.json({ ok: true, orderId: order.id, status: order.status });
  } catch (error) { next(error); }
});
app.get('/api/orders', requireDatabase, authenticate, async (req, res, next) => {
  try { res.json({ orders: await Order.find({ userId: req.user.id }).sort({ createdAt: -1 }).limit(50).lean() }); } catch (error) { next(error); }
});

app.post('/api/chat', async (req, res) => {
  const message = String(req.body.message || '').trim().slice(0, 1200);
  if (!message) return res.status(400).json({ error: 'Type a message to chat.' });
  if (!process.env.GEMINI_API_KEY) return res.json({ reply: 'I’m SV, your shopping assistant. I can help you explore products, compare prices, find order and payment support, or connect with our team. Add GEMINI_API_KEY in Render to enable AI-generated answers.' });
  try {
    const ai = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    const model = ai.getGenerativeModel({ model: process.env.GEMINI_MODEL || 'gemini-2.0-flash', systemInstruction: 'You are SV, a friendly shopping assistant for SV HUB, an Indian online marketplace. Give concise helpful shopping guidance. Never claim an order, refund, payment, stock, or account action has been completed. Do not ask for OTPs, passwords, card numbers, or sensitive personal data. For account-specific support, direct users to Help & Support.' });
    const result = await model.generateContent({ contents: [{ role: 'user', parts: [{ text: message }] }], generationConfig: { maxOutputTokens: 220, temperature: 0.6 } });
    res.json({ reply: result.response.text() });
  } catch (error) { console.error('Chat provider error:', error.message); res.status(502).json({ error: 'The shopping assistant is temporarily unavailable.' }); }
});

// Serve only the frontend assets; never expose source, configuration, or secrets.
app.use((req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  if (['/', '/index.html', '/style.css', '/script.js', '/favicon.ico'].includes(req.path)) return next();
  return res.status(404).send('Not found');
});
app.use(express.static(path.join(__dirname), { dotfiles: 'deny', index: 'index.html', fallthrough: true }));
app.use((req, res) => res.status(404).json({ error: 'Not found.' }));
app.use((error, req, res, next) => { console.error(error); res.status(500).json({ error: isProduction ? 'Something went wrong.' : error.message }); });

async function start() {
  if (isProduction && (!process.env.MONGODB_URI || !process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32 || !process.env.OTP_SECRET || process.env.OTP_SECRET.length < 32)) {
    throw new Error('Set MONGODB_URI, JWT_SECRET and OTP_SECRET (32+ characters) before starting in production.');
  }
  if (process.env.MONGODB_URI) {
    await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
    if (await Product.countDocuments() === 0) await Product.insertMany(demoProducts);
    console.info('Connected to MongoDB; demo catalog initialized when empty.');
  } else console.warn('MONGODB_URI is unset; database-backed endpoints return 503.');
  app.listen(PORT, '0.0.0.0', () => console.info(`SV HUB listening on ${PORT}`));
}
start().catch(error => { console.error('Startup failed:', error.message); process.exit(1); });
