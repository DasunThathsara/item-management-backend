import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { itemSchema, categorySchema } from './validation.js';

const app = express();
app.use(helmet());
app.use(cors({ origin: process.env.CLIENT_ORIGIN || 'http://localhost:5173' }));
app.use(express.json({ limit: '100kb' }));
// Keep the previous collection so existing household items remain available.
const Item = mongoose.model('Product', new mongoose.Schema({
  name: { type: String, required: true },
  quantity: { type: Number, required: true, min: 0 },
  category: { type: String, required: true }
}, { timestamps: true }));
const Category = mongoose.model('Category', new mongoose.Schema({
  name: { type: String, required: true },
  key: { type: String, required: true, unique: true },
  revision: { type: Number, default: 0 }
}, { timestamps: true }));
const route = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const fail = (status, message) => Object.assign(new Error(message), { status });
const itemFields = 'name quantity category';

app.get('/api/health', (req, res) => res.json({ status: mongoose.connection.readyState === 1 ? 'ok' : 'unavailable', database: 'inventory_db' }));
app.get('/api/items', route(async (req, res) => res.json(await Item.find().select(itemFields).sort({ createdAt: -1 }).lean())));
app.get('/api/categories', route(async (req, res) => res.json(await Category.find().select('name').sort({ name: 1 }).lean())));
app.post('/api/categories', route(async (req, res) => {
  const { name } = categorySchema.parse(req.body);
  const category = await Category.create({ name, key: name.toLowerCase() });
  res.status(201).json({ _id: category._id, name: category.name });
}));
async function saveItem(req, res, editing) {
  const data = itemSchema.parse(req.body);
  let result;
  // Touch the category so deletion cannot race with assignment of an item.
  await mongoose.connection.transaction(async session => {
    const category = await Category.findOneAndUpdate(
      { key: data.category.toLowerCase() }, { $inc: { revision: 1 } }, { new: true, session }
    );
    if (!category) throw fail(400, 'Choose an existing category.');
    const details = { ...data, category: category.name };
    if (editing) {
      result = await Item.findByIdAndUpdate(req.params.id, { $set: details }, { new: true, runValidators: true, session }).select(itemFields);
      if (!result) throw fail(404, 'Item not found.');
    } else {
      const [item] = await Item.create([details], { session });
      result = { _id: item._id, ...details };
    }
  });
  res.status(editing ? 200 : 201).json(result);
}
app.post('/api/items', route((req, res) => saveItem(req, res, false)));
app.put('/api/items/:id', route((req, res) => saveItem(req, res, true)));
app.delete('/api/items/:id', route(async (req, res) => {
  if (!await Item.findByIdAndDelete(req.params.id)) throw fail(404, 'Item not found.');
  res.status(204).end();
}));
app.delete('/api/categories/:id', route(async (req, res) => {
  await mongoose.connection.transaction(async session => {
    const category = await Category.findById(req.params.id).session(session);
    if (!category) throw fail(404, 'Category not found.');
    if (await Item.exists({ category: category.name }).session(session)) throw fail(409, 'This category contains items. Move or delete those items first.');
    await Category.deleteOne({ _id: category._id }, { session });
  });
  res.status(204).end();
}));
app.get('/', (req, res) => res.json({ name: 'Home inventory API', health: '/api/health' }));
app.use((req, res) => res.status(404).json({ message: 'Endpoint not found' }));
app.use((err, req, res, next) => {
  if (err.name === 'ZodError') return res.status(400).json({ message: err.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ') });
  if (err.code === 11000) return res.status(409).json({ message: 'This category already exists.' });
  if (err.name === 'CastError') return res.status(400).json({ message: 'Invalid ID.' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ message: 'Invalid JSON.' });
  if (err.status) return res.status(err.status).json({ message: err.message });
  console.error(err.message);
  res.status(500).json({ message: 'An unexpected server error occurred.' });
});
try {
  if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI in server/.env');
  await mongoose.connect(process.env.MONGODB_URI, { dbName: 'inventory_db', serverSelectionTimeoutMS: 10000 });
  await Promise.all([Item.init(), Category.init()]);
  // Remove only the obsolete unique SKU index from the previous version.
  for (const index of await Item.collection.indexes()) {
    if (index.unique && Object.keys(index.key).length === 1 && index.key.sku === 1) await Item.collection.dropIndex(index.name);
  }
  for (const name of await Item.distinct('category')) {
    if (typeof name !== 'string' || !name.trim()) continue;
    const category = await Category.findOneAndUpdate(
      { key: name.trim().toLowerCase() }, { $setOnInsert: { name: name.trim() } }, { upsert: true, new: true }
    );
    if (name !== category.name) await Item.updateMany({ category: name }, { $set: { category: category.name } });
  }
  const port = process.env.PORT || 4000;
  const server = app.listen(port, () => console.log(`Home inventory API listening on port ${port}`));
  server.on('error', async err => {
    console.error(err.code === 'EADDRINUSE' ? `Port ${port} is already in use. Stop the other server or set a different PORT.` : err.message);
    await mongoose.disconnect(); process.exit(1);
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(async () => { await mongoose.disconnect(); process.exit(0); }));
} catch (err) { console.error(`Startup failed: ${err.message}`); process.exit(1); }
