/** Copy one restaurant from the local archive to an empty MongoDB target. Dry-run by default. */
import 'dotenv/config';
import { resolve } from 'node:path';
import { readdir, readFile } from 'node:fs/promises';
import mongoose from 'mongoose';
import '../models';
import { LAYOUT, collectionFor } from '../store';
import { setRoot, walk, readLines } from '../store/io';
import { revive } from '../store/descriptor';

async function main() {
  if (process.env.DATA_STORE === 'mongodb') throw new Error('Run migration with DATA_STORE=archive so the source is the local archive.');
  const restaurantId = process.argv[2];
  if (!restaurantId || !mongoose.isValidObjectId(restaurantId)) throw new Error('Supply the restaurant ID as the first argument.');
  const apply = process.argv.includes('--apply');
  if (apply && !process.argv.includes('--offline-confirmed')) throw new Error('Stop the application and pass --offline-confirmed before applying, so writes cannot race the migration.');
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('Set MONGODB_URI to the target database.');
  setRoot(resolve(process.cwd(), process.env.ARCHIVE_DIR || '.data/archive'));
  const sourceFiles = await walk();
  const docs = new Map<string, Record<string, unknown>[]>();
  let restaurantFolder: string | undefined;
  for (const file of sourceFiles) {
    const layout = LAYOUT.find((item) => file.split('/').at(-1) === `${item.file}.jsonl`);
    if (!layout || ['LoginCode', 'EmailCode'].includes(layout.model)) continue;
    const collection = collectionFor(layout.model);
    for (const line of await readLines(file)) {
      let doc: Record<string, any>;
      try { doc = revive(collection.descriptor, JSON.parse(line)) as Record<string, any>; }
      catch { throw new Error(`Cannot parse an archive record in ${file}; migration stopped.`); }
      const selected = layout.model === 'Restaurant' ? String(doc._id) === restaurantId
        : layout.model === 'Counter' ? String(doc.key ?? '').split(':').includes(restaurantId)
        : String(doc.restaurantId ?? '') === restaurantId;
      if (!selected) continue;
      if (layout.scope === 'restaurant') {
        const top = file.split('/')[0];
        if (restaurantFolder && restaurantFolder !== top) throw new Error('Restaurant records span multiple folders; resolve before migration.');
        restaurantFolder = top;
      }
      const list = docs.get(layout.model) ?? [];
      list.push(doc);
      docs.set(layout.model, list);
    }
  }
  if ((docs.get('Restaurant')?.length ?? 0) !== 1) throw new Error('Exactly one matching restaurant is required.');
  for (const [name, values] of docs) {
    const ids = values.map((item) => String(item._id ?? ''));
    if (ids.some((id) => !id) || new Set(ids).size !== ids.length) throw new Error(`Duplicate or missing IDs in ${name}; migration stopped.`);
  }
  const connection = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 10000, autoIndex: false, autoCreate: false }).asPromise();
  try {
    for (const [name, values] of docs) {
      const source = collectionFor(name);
      const target = connection.model(name, source.real.schema);
      const matches = await target.countDocuments({});
      if (matches) throw new Error(`Target already contains ${matches} ${name} records; migration requires empty target collections.`);
    }
    const reportFiles: { path: string; text: string }[] = [];
    if (restaurantFolder) {
      const reportDir = resolve(process.cwd(), process.env.ARCHIVE_DIR || '.data/archive', restaurantFolder, 'report');
      let names: string[] = [];
      try { names = await readdir(reportDir); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      for (const name of names.filter((item) => /^\d{4}-\d{2}-\d{2}-day-close\.(json|csv)$/.test(item))) {
        reportFiles.push({ path: `${restaurantId}/report/${name}`, text: await readFile(resolve(reportDir, name), 'utf8') });
      }
    }
    if (reportFiles.length && await connection.collection('archive_reports').countDocuments({})) throw new Error('Target already contains reports; migration requires an empty report collection.');
    const summary = Object.fromEntries([...docs].map(([name, values]) => [name, values.length]));
    console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', records: summary, reports: reportFiles.length }));
    if (!apply) return;
    for (const [name, values] of docs) {
      const model = connection.model(name, collectionFor(name).real.schema);
      const cast = values.map((value) => model.hydrate(value).toObject({ depopulate: true }));
      await model.collection.insertMany(cast as any[]);
    }
    if (reportFiles.length) await connection.collection('archive_reports').insertMany(reportFiles);
    for (const [name, values] of docs) {
      const count = await connection.model(name, collectionFor(name).real.schema).countDocuments({ _id: { $in: values.map((doc) => doc._id) } });
      if (count !== values.length) throw new Error(`Post-copy count mismatch in ${name}; do not switch to MongoDB.`);
    }
    console.log('Migration finished. Keep the local archive as a backup until the target is verified.');
  } finally { await connection.close(); }
}
void main().catch((error) => { console.error(error instanceof Error ? error.message : 'Migration failed'); process.exitCode = 1; });
