import { MongoClient } from "mongodb";

const uri =
  process.env.Mongodb_URI ||
  process.env.MONGODB_URI ||
  process.env.mongodb_uri;

if (!uri) {
  console.error("FAILED: No MongoDB URI found.");
  process.exit(1);
}

const client = new MongoClient(uri, {
  serverSelectionTimeoutMS: 10000
});

try {
  await client.connect();
  await client.db("admin").command({ ping: 1 });
  console.log("SUCCESS: MongoDB connection established.");
} catch (error) {
  console.error("FAILED:", error.name);
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await client.close().catch(() => {});
}
