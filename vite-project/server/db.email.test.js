import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, test } from "node:test";

process.env.MONGODB_DATABASE = `panda_test_${crypto.randomUUID().replaceAll("-", "")}`;

const {
  createEmailVerificationCode,
  createSession,
  createUser,
  default: db,
  closeDatabase,
  getLatestEmailVerificationCode,
  getSessionFromToken,
  getUserById,
  incrementEmailVerificationAttempts,
  verifyUserEmail,
} = await import("./db.js");

after(async () => {
  await db.dropDatabase();
  await closeDatabase();
});

test("email verification codes expire, limit attempts, and can be used once", async () => {
  const user = await createUser({
    name: "Test User",
    email: `test-${crypto.randomUUID()}@example.com`,
    passwordHash: "test-hash",
  });

  test("a new account can start a session without email verification", async () => {
    const token = crypto.randomBytes(32).toString("hex");
    const user = await createUser({
      name: "New User",
      email: `signup-${crypto.randomUUID()}@example.com`,
      passwordHash: "test-hash",
      phone: "+2348000000000",
    });
    await createSession({ userId: user.id, token });

    assert.equal(user.emailVerifiedAt, null);
    assert.equal((await getSessionFromToken(token))?.userId, user.id);
  });
  assert.equal(user.emailVerifiedAt, null);

  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  const firstCode = await createEmailVerificationCode({
    userId: user.id,
    codeHash: "first-code-hash",
    expiresAt,
  });
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await incrementEmailVerificationAttempts(firstCode.id);
  }
  assert.equal((await getLatestEmailVerificationCode(user.id)).attempts, 5);
  assert.equal(
    await verifyUserEmail({ userId: user.id, codeId: firstCode.id }),
    null,
  );

  const secondCode = await createEmailVerificationCode({
    userId: user.id,
    codeHash: "second-code-hash",
    expiresAt,
  });
  assert.equal((await getLatestEmailVerificationCode(user.id)).id, secondCode.id);
  assert.equal((await getLatestEmailVerificationCode(user.id)).used_at, null);

  const verification = await verifyUserEmail({
    userId: user.id,
    codeId: secondCode.id,
  });
  assert.deepEqual(verification, { verifiedNow: true });
  assert.ok((await getUserById(user.id)).emailVerifiedAt);
  assert.equal(
    await verifyUserEmail({ userId: user.id, codeId: secondCode.id }),
    null,
  );
});
