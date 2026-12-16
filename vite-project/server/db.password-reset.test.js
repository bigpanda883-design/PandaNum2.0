import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, test } from "node:test";

process.env.MONGODB_DATABASE = `panda_test_${crypto.randomUUID().replaceAll("-", "")}`;

const {
  completePasswordReset,
  createPasswordResetToken,
  createSession,
  createUser,
  default: db,
  closeDatabase,
  getPasswordResetTokenByHash,
  getSessionFromToken,
  getUserById,
} = await import("./db.js");

after(async () => {
  await db.dropDatabase();
  await closeDatabase();
});

async function createTestUser() {
  return createUser({
    name: "Reset Test",
    email: `reset-${crypto.randomUUID()}@example.com`,
    passwordHash: "old-password-hash",
  });
}

test("password reset token is single-use and replaces existing sessions", async () => {
  const user = await createTestUser();
  const tokenHash = crypto.randomBytes(32).toString("hex");
  const reset = await createPasswordResetToken({
    userId: user.id,
    tokenHash,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
  const oldSessionToken = crypto.randomBytes(32).toString("hex");
  const newSessionToken = crypto.randomBytes(32).toString("hex");
  await createSession({ userId: user.id, token: oldSessionToken });

  const result = await completePasswordReset({
    userId: user.id,
    passwordHash: "new-password-hash",
    resetTokenId: reset.id,
    sessionToken: newSessionToken,
  });

  assert.equal(result.token, newSessionToken);
  assert.equal((await getUserById(user.id)).passwordHash, "new-password-hash");
  assert.equal(await getSessionFromToken(oldSessionToken), null);
  assert.equal((await getSessionFromToken(newSessionToken))?.userId, user.id);
  assert.ok((await getPasswordResetTokenByHash(tokenHash)).used_at);
  assert.equal(
    await completePasswordReset({
      userId: user.id,
      passwordHash: "replayed-password-hash",
      resetTokenId: reset.id,
      sessionToken: crypto.randomBytes(32).toString("hex"),
    }),
    null,
  );
  assert.equal((await getUserById(user.id)).passwordHash, "new-password-hash");
});

test("expired password reset token cannot update the password", async () => {
  const user = await createTestUser();
  const reset = await createPasswordResetToken({
    userId: user.id,
    tokenHash: crypto.randomBytes(32).toString("hex"),
    expiresAt: new Date(Date.now() - 60_000).toISOString(),
  });

  assert.equal(
    await completePasswordReset({
      userId: user.id,
      passwordHash: "new-password-hash",
      resetTokenId: reset.id,
      sessionToken: crypto.randomBytes(32).toString("hex"),
    }),
    null,
  );
  assert.equal((await getUserById(user.id)).passwordHash, "old-password-hash");
});
