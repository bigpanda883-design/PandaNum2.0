import path from "node:path";
import Database from "better-sqlite3";
import { MongoClient } from "mongodb";

const uri = process.env.Mongodb_URI || process.env.MONGODB_URI;
const sqlitePath = process.env.DATA_DIR
  ? path.join(path.resolve(process.env.DATA_DIR), "panda.db")
  : path.join(process.cwd(), "server", "data", "panda.db");
const dryRun = process.argv.includes("--dry-run");
const confirmed = process.argv.includes("--confirm");
if (!dryRun && !confirmed) {
  throw new Error(
    "This writes legacy records to MongoDB. Review with --dry-run, then rerun with --confirm.",
  );
}
if (!dryRun && !uri) {
  throw new Error("Set Mongodb_URI (or MONGODB_URI) in the server environment.");
}

const source = new Database(sqlitePath, { readonly: true, fileMustExist: true });
const tableNames = source
  .prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  )
  .all()
  .map(({ name }) => name);
const tables = tableNames.map((name) => {
  const quoted = `"${name.replaceAll('"', '""')}"`;
  const columns = source.prepare(`PRAGMA table_info(${quoted})`).all();
  const primaryKey = columns.find((column) => column.pk > 0)?.name;
  if (!primaryKey) throw new Error(`Table ${name} has no primary key; migration stopped.`);
  const rows = source.prepare(`SELECT * FROM ${quoted}`).all();
  return { name, primaryKey, rows };
});
source.close();

if (dryRun) {
  for (const { name, rows } of tables) console.log(`${name}: ${rows.length} rows`);
  console.log(`Dry run complete for ${sqlitePath}. No MongoDB connection was opened.`);
  process.exit(0);
}

const client = new MongoClient(uri);
try {
  await client.connect();
  const uriDatabaseName = new URL(uri).pathname.replace(/^\//, "");
  const databaseName =
    process.env.MONGODB_DATABASE || decodeURIComponent(uriDatabaseName) || "pandanumb";
  const database = client.db(databaseName);

  // Preflight all collections before writing so a rerun cannot silently mix
  // this legacy dataset with an unrelated non-empty target database.
  const existing = await database.listCollections({}, { nameOnly: true }).toArray();
  const existingNames = new Set(existing.map(({ name }) => name));
  const colliding = [];
  for (const { name } of tables) {
    if (!existingNames.has(name)) continue;
    if ((await database.collection(name).estimatedDocumentCount()) > 0) {
      colliding.push(name);
    }
  }
  if (colliding.length) {
    throw new Error(
      `Target collections already contain data: ${colliding.join(", ")}. ` +
        "Migration stopped without writing. Use an empty target database or merge the records deliberately.",
    );
  }

  for (const { name, primaryKey, rows } of tables) {
    if (!rows.length) {
      await database.createCollection(name).catch((error) => {
        if (error.codeName !== "NamespaceExists") throw error;
      });
      console.log(`${name}: created empty collection`);
      continue;
    }

    const collection = database.collection(name);
    const documents = rows.map((row) => ({ ...row, _id: row[primaryKey] }));
    await collection.insertMany(documents, { ordered: true });
    console.log(`${name}: migrated ${documents.length} rows`);
  }

  await database.collection("_migrations").updateOne(
    { _id: "sqlite-panda-db-v1" },
    {
      $set: {
        source: "better-sqlite3",
        sourcePath: path.basename(sqlitePath),
        completedAt: new Date().toISOString(),
        collections: tables.map(({ name, rows }) => ({ name, count: rows.length })),
      },
    },
    { upsert: true },
  );
  console.log(`Migration complete into MongoDB database "${databaseName}".`);
} finally {
  await client.close();
}
