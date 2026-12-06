import { resolve } from 'node:path';
import mongoose from 'mongoose';
import { env } from './env';
import { startStore } from '../store';

/**
 * The restaurant's records are folders of JSON lines on this machine, so "connecting" means reading
 * that tree into memory once, before the first request is served. There is no server to reach and
 * nothing to fall back to: if the folder cannot be read, the process must say so rather than start
 * and answer with an empty restaurant.
 */
export async function connectDb(): Promise<void> {
  if (env.DATA_STORE === 'mongodb') {
    if (!env.MONGODB_URI) throw new Error('MONGODB_URI is required when DATA_STORE is mongodb');
    await mongoose.connect(env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
    await mongoose.connection.collection('archive_reports').createIndex({ path: 1 }, { unique: true });
    console.log('[store] connected to MongoDB');
    return;
  }
  const dir = resolve(process.cwd(), env.ARCHIVE_DIR);
  const { files, documents } = await startStore(dir);
  if (documents) console.log(`[store] ${documents} records across ${files} files in ${dir}`);
  else console.log(`[store] the archive is empty — ${dir}`);
}

export async function disconnectDb(): Promise<void> {
  if (env.DATA_STORE === 'mongodb') await mongoose.disconnect();
}
