/** Read-only summary of stored document sizes, without printing document contents. */
import 'dotenv/config';
import mongoose from 'mongoose';

async function main() {
  if (!process.env.MONGODB_URI) throw new Error('MongoDB is not configured');
  const connection = await mongoose.createConnection(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 }).asPromise();
  try {
    const collections = await connection.db!.listCollections({}, { nameOnly: true }).toArray();
    for (const { name } of collections) {
      const rows = await connection.db!.collection(name).aggregate<{ count: number; bytes: number }>([
        { $group: { _id: null, count: { $sum: 1 }, bytes: { $sum: { $bsonSize: '$$ROOT' } } } },
      ]).toArray();
      console.log(`${name}: ${rows[0]?.count ?? 0} records, ${rows[0]?.bytes ?? 0} document bytes`);
    }
    console.log('Document bytes exclude indexes and database overhead.');
  } finally {
    await connection.close();
  }
}

main().catch((error) => { console.error('Could not read storage usage:', error.name); process.exitCode = 1; });
