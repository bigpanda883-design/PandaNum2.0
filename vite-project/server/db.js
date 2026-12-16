import crypto from "node:crypto";
import { MongoClient } from "mongodb";

const uri = process.env.Mongodb_URI || process.env.MONGODB_URI || process.env.mongodb_uri;
if (!uri) throw new Error("Mongodb_URI must be set in the server environment.");

const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });
await client.connect();
const uriDatabaseName = decodeURIComponent(new URL(uri).pathname.replace(/^\//, ""));
export const DATABASE_NAME = process.env.MONGODB_DATABASE || uriDatabaseName || "pandanumb";
const db = client.db(DATABASE_NAME);
const col = (name) => db.collection(name);

// The SQLite partial indexes excluded empty strings. MongoDB partial indexes
// use a string range to express the same rule without indexing blank values.
await Promise.all([
  col("users").createIndex({ email: 1 }, { unique: true, name: "users_email_unique" }),
  col("users").createIndex({ phone: 1 }, { unique: true, partialFilterExpression: { phone: { $gt: "" } }, name: "users_phone_unique" }),
  col("sessions").createIndex({ token_hash: 1 }, { unique: true, name: "sessions_token_hash_unique" }),
  col("email_verification_codes").createIndex({ user_id: 1, created_at: -1 }),
  col("password_reset_codes").createIndex({ user_id: 1, created_at: -1 }),
  col("password_reset_tokens").createIndex({ token_hash: 1 }, { unique: true, name: "reset_token_hash_unique" }),
  col("wallet_ledger").createIndex({ user_id: 1, reference: 1, reason: 1 }, { unique: true, partialFilterExpression: { reference: { $gt: "" } }, name: "wallet_reference_unique" }),
  col("wallet_ledger").createIndex({ user_id: 1, created_at: -1 }),
  col("payments").createIndex({ reference: 1 }, { unique: true, name: "payments_reference_unique" }),
  col("webhook_events").createIndex({ provider: 1, event_key: 1 }, { unique: true, name: "webhook_event_unique" }),
  col("webhook_events").createIndex({ received_at: -1 }),
  col("virtual_accounts").createIndex({ provider: 1, user_id: 1 }, { unique: true, name: "virtual_account_user_provider_unique" }),
  col("virtual_accounts").createIndex({ provider: 1, account_number: 1 }, { unique: true, partialFilterExpression: { account_number: { $gt: "" } }, name: "virtual_account_number_unique" }),
  col("virtual_accounts").createIndex({ provider: 1, tx_ref: 1 }, { unique: true, partialFilterExpression: { tx_ref: { $gt: "" } }, name: "virtual_account_tx_ref_unique" }),
  col("deposits").createIndex({ flw_transaction_id: 1 }, { unique: true, name: "deposit_transaction_unique" }),
  col("deposits").createIndex({ user_id: 1, created_at: -1 }),
  col("deposits").createIndex({ status: 1, created_at: -1 }),
]);

export async function closeDatabase() { await client.close(); }
export async function countUsers() { return col("users").countDocuments(); }
export function nowIso() { return new Date().toISOString(); }
export function hashToken(token) { return crypto.createHash("sha256").update(token).digest("hex"); }
export function parseJson(value, fallback = []) {
  if (value == null || value === "") return fallback;
  if (typeof value === "object") return value;
  try { return JSON.parse(value); } catch { return fallback; }
}
const id = () => crypto.randomUUID();
const duplicateKey = (error) => error?.code === 11000 || String(error?.message || "").includes("UNIQUE");
const first = (r) => r || null;
const dateSort = { created_at: -1, id: -1 };

function normalizeUser(row) {
  if (!row) return null;
  return {
    id: row.id, name: row.name, fullName: row.name, email: row.email,
    emailVerifiedAt: row.email_verified_at || null, phone: row.phone || "",
    passwordHash: row.password_hash, walletBalance: Number(row.wallet_balance || 0),
    transactions: parseJson(row.transactions, []), notifications: parseJson(row.notifications, []),
    numbers: parseJson(row.purchased_numbers, []), activations: parseJson(row.activations, []),
    referralData: parseJson(row.referral_data, {}), profileData: parseJson(row.profile_data, {}),
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}
export function safeUser(user) {
  if (!user) return null;
  return {
    id: user.id, fullName: user.name || user.fullName, name: user.name || user.fullName,
    email: user.email, emailVerified: Boolean(user.emailVerifiedAt), phone: user.phone || "",
    walletBalance: Number(user.walletBalance || 0),
    transactions: Array.isArray(user.transactions) ? user.transactions : [],
    notifications: Array.isArray(user.notifications) ? user.notifications : [],
    numbers: Array.isArray(user.numbers) ? user.numbers : [],
    activations: Array.isArray(user.activations) ? user.activations : [],
    referralData: user.referralData || {}, profileData: user.profileData || {},
  };
}

export async function createUser({ name, email, passwordHash, phone = "" }) {
  const now = nowIso();
  const user = {
    id: id(), name, email: email.trim().toLowerCase(), phone, password_hash: passwordHash,
    email_verified_at: null, wallet_balance: 0, transactions: [], notifications: [],
    purchased_numbers: [], activations: [], referral_data: { referralCode: null, referredBy: null },
    profile_data: { bio: "", avatar: null, timezone: "UTC" }, created_at: now, updated_at: now,
  };
  try { await col("users").insertOne({ ...user, _id: user.id }); }
  catch (error) { if (duplicateKey(error)) throw new Error("UNIQUE constraint failed: users.email or users.phone"); throw error; }
  return normalizeUser(user);
}
export async function getUserByEmail(email) { return normalizeUser(await col("users").findOne({ email: String(email).trim().toLowerCase() })); }
export async function getUserByPhone(phone) {
  const value = String(phone || "").trim();
  return value ? normalizeUser(await col("users").findOne({ phone: value })) : null;
}
export async function getUserById(userId) { return normalizeUser(await col("users").findOne({ id: String(userId) })); }

export async function createSession({ userId, token }) {
  const session = { id: id(), user_id: userId, token_hash: hashToken(token), created_at: nowIso(), expires_at: new Date(Date.now() + 7 * 86400000).toISOString() };
  await col("sessions").insertOne({ ...session, _id: session.id });
  return { id: session.id, token, expiresAt: session.expires_at };
}
export async function getSessionFromToken(token) {
  const row = await col("sessions").findOne({ token_hash: hashToken(token), expires_at: { $gt: nowIso() } });
  return row ? { id: row.id, userId: row.user_id, expiresAt: row.expires_at } : null;
}
export async function deleteSessionByToken(token) { await col("sessions").deleteOne({ token_hash: hashToken(token) }); }
export async function deleteAllSessionsForUser(userId) { await col("sessions").deleteMany({ user_id: userId }); }
export async function updateUserPassword(userId, passwordHash) { await col("users").updateOne({ id: userId }, { $set: { password_hash: passwordHash, updated_at: nowIso() } }); }

export async function updatePasswordAndCreateSession({ userId, passwordHash, token }) {
  const session = client.startSession();
  let created;
  try { await session.withTransaction(async () => {
    await col("users").updateOne({ id: userId }, { $set: { password_hash: passwordHash, updated_at: nowIso() } }, { session });
    await col("sessions").deleteMany({ user_id: userId }, { session });
    const now = nowIso();
    const row = { id: id(), user_id: userId, token_hash: hashToken(token), created_at: now, expires_at: new Date(Date.now() + 7 * 86400000).toISOString() };
    await col("sessions").insertOne({ ...row, _id: row.id }, { session });
    created = { id: row.id, token, expiresAt: row.expires_at };
  }); return created; } finally { await session.endSession(); }
}
export async function completePasswordReset({ userId, passwordHash, resetTokenId, sessionToken }) {
  const session = client.startSession(); let result = null;
  try { await session.withTransaction(async () => {
    const now = nowIso();
    const tokenUpdate = await col("password_reset_tokens").updateOne({ id: resetTokenId, user_id: userId, used_at: null, expires_at: { $gt: now } }, { $set: { used_at: now } }, { session });
    if (!tokenUpdate.modifiedCount) return;
    await col("users").updateOne({ id: userId }, { $set: { password_hash: passwordHash, updated_at: now } }, { session });
    await col("password_reset_codes").updateMany({ user_id: userId, used_at: null }, { $set: { used_at: now } }, { session });
    await col("password_reset_tokens").deleteMany({ user_id: userId, id: { $ne: resetTokenId } }, { session });
    await col("sessions").deleteMany({ user_id: userId }, { session });
    const row = { id: id(), user_id: userId, token_hash: hashToken(sessionToken), created_at: now, expires_at: new Date(Date.now() + 7 * 86400000).toISOString() };
    await col("sessions").insertOne({ ...row, _id: row.id }, { session });
    result = { id: row.id, token: sessionToken, expiresAt: row.expires_at };
  }); return result; } finally { await session.endSession(); }
}
export async function updateUserProfile({ userId, name, phone }) {
  await col("users").updateOne({ id: userId }, { $set: { name, phone, updated_at: nowIso() } });
  return getUserById(userId);
}
export async function updateUserWalletBalance(userId, balance) {
  await col("users").updateOne({ id: userId }, { $set: { wallet_balance: Number(balance || 0), updated_at: nowIso() } });
  return getUserById(userId);
}
async function mutateUserArray(userId, field, transform) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const row = await col("users").findOne({ id: userId }); if (!row) return null;
    const current = parseJson(row[field], []);
    const result = await col("users").updateOne(
      { id: userId, [field]: row[field] },
      { $set: { [field]: transform(Array.isArray(current) ? current : []), updated_at: nowIso() } },
    );
    if (result.modifiedCount) return getUserById(userId);
  }
  throw new Error("USER_UPDATE_CONTENTION");
}
export async function appendUserTransaction(userId, transaction) { return mutateUserArray(userId, "transactions", (rows) => [transaction, ...rows].slice(0, 500)); }
export async function appendUserNumber(userId, number) { return mutateUserArray(userId, "purchased_numbers", (rows) => [number, ...rows].slice(0, 500)); }
export async function updateUserNumber(userId, numberId, patch) { return mutateUserArray(userId, "purchased_numbers", (rows) => rows.map((entry) => entry.id === numberId ? { ...entry, ...patch } : entry)); }

export async function createEmailVerificationCode({ userId, codeHash, expiresAt }) {
  const createdAt = nowIso(), codeId = id();
  const session = client.startSession();
  try { await session.withTransaction(async () => {
    await col("email_verification_codes").updateMany({ user_id: userId, used_at: null }, { $set: { used_at: createdAt } }, { session });
    const row = { id: codeId, user_id: userId, code_hash: codeHash, expires_at: expiresAt, attempts: 0, used_at: null, created_at: createdAt };
    await col("email_verification_codes").insertOne({ ...row, _id: codeId }, { session });
  }); return { id: codeId }; } finally { await session.endSession(); }
}
export async function getLatestEmailVerificationCode(userId) { return col("email_verification_codes").find({ user_id: userId }).sort({ created_at: -1, id: -1 }).limit(1).next(); }
export async function incrementEmailVerificationAttempts(codeId) { await col("email_verification_codes").updateOne({ id: codeId, used_at: null }, { $inc: { attempts: 1 } }); }
export async function verifyUserEmail({ userId, codeId }) {
  const session = client.startSession(); let result = null;
  try { await session.withTransaction(async () => {
    const now = nowIso();
    const updated = await col("email_verification_codes").updateOne({ id: codeId, user_id: userId, used_at: null, expires_at: { $gt: now }, attempts: { $lt: 5 } }, { $set: { used_at: now } }, { session });
    if (!updated.modifiedCount) return;
    const user = await col("users").findOne({ id: userId }, { session }); if (!user) return;
    const verifiedNow = !user.email_verified_at;
    if (verifiedNow) await col("users").updateOne({ id: userId, email_verified_at: null }, { $set: { email_verified_at: now, updated_at: now } }, { session });
    result = { verifiedNow };
  }); return result; } finally { await session.endSession(); }
}
export async function createPasswordResetCode({ userId, codeHash, expiresAt }) {
  const row = { id: id(), user_id: userId, code_hash: codeHash, expires_at: expiresAt, attempts: 0, used_at: null, created_at: nowIso(), verified_at: null, token_id: null };
  await col("password_reset_codes").insertOne({ ...row, _id: row.id }); return { id: row.id };
}
export async function getLatestPasswordResetCode(userId) { return col("password_reset_codes").find({ user_id: userId }).sort({ created_at: -1, id: -1 }).limit(1).next(); }
export async function incrementPasswordResetAttempts(codeId) { await col("password_reset_codes").updateOne({ id: codeId }, { $inc: { attempts: 1 } }); }
export async function markPasswordResetUsed(codeId) { await col("password_reset_codes").updateOne({ id: codeId }, { $set: { used_at: nowIso() }, $inc: { attempts: 1 } }); }
export async function getPasswordResetAttempts(codeId) { return Number((await col("password_reset_codes").findOne({ id: codeId }))?.attempts || 0); }
export async function markPasswordResetCodeVerified(codeId, tokenId) { await col("password_reset_codes").updateOne({ id: codeId }, { $set: { verified_at: nowIso(), token_id: tokenId } }); }
export async function getVerifiedPasswordResetCode(userId) { return col("password_reset_codes").find({ user_id: userId, verified_at: { $ne: null }, used_at: null }).sort({ verified_at: -1 }).limit(1).next(); }
export async function invalidatePasswordResetCodesForUser(userId) { await col("password_reset_codes").updateMany({ user_id: userId, used_at: null }, { $set: { used_at: nowIso() } }); }
export async function invalidatePasswordResetTokensForUser(userId, keepTokenId = null) { await col("password_reset_tokens").deleteMany({ user_id: userId, ...(keepTokenId ? { id: { $ne: keepTokenId } } : {}) }); }
export async function createPasswordResetToken({ userId, tokenHash, expiresAt }) { const row = { id: id(), user_id: userId, token_hash: tokenHash, expires_at: expiresAt, used_at: null, created_at: nowIso() }; await col("password_reset_tokens").insertOne({ ...row, _id: row.id }); return { id: row.id, expiresAt }; }
export async function getPasswordResetTokenByHash(tokenHash) { return first(await col("password_reset_tokens").findOne({ token_hash: String(tokenHash || "") })); }
export async function markPasswordResetTokenUsed(tokenId) { await col("password_reset_tokens").updateOne({ id: tokenId }, { $set: { used_at: nowIso() } }); }

export const LEDGER_REASONS = Object.freeze({ DEPOSIT: "deposit", PURCHASE: "purchase", REFUND: "refund", ADJUSTMENT: "adjustment", REVERSAL: "reversal" });
function assertPositiveAmount(amount) { const value = Number(amount); if (!Number.isFinite(value) || value <= 0) throw new Error("LEDGER_INVALID_AMOUNT"); return Math.round(value * 100) / 100; }
function walletResult(row) { return { balance: Number(row.balance_after), entryId: row.id, alreadyApplied: false }; }
async function applyCredit({ userId, amount, reason, reference, metadata, session }) {
  const previous = await col("wallet_ledger").findOne({ user_id: userId, reference: String(reference || ""), reason }, { session });
  if (previous) return { ...walletResult(previous), alreadyApplied: true };
  const user = await col("users").findOneAndUpdate({ id: userId }, { $inc: { wallet_balance: amount }, $set: { updated_at: nowIso() } }, { session, returnDocument: "after" });
  if (!user) throw new Error("UNKNOWN_USER");
  const row = { id: id(), user_id: userId, kind: "credit", amount, balance_after: Number(user.wallet_balance), reason, reference: String(reference || ""), metadata, created_at: nowIso() };
  await col("wallet_ledger").insertOne({ ...row, _id: row.id }, { session });
  return walletResult(row);
}
export async function creditWallet({ userId, amount, reason = LEDGER_REASONS.DEPOSIT, reference = "", metadata = {} }) {
  const value = assertPositiveAmount(amount), session = client.startSession(); let result;
  try { await session.withTransaction(async () => { result = await applyCredit({ userId, amount: value, reason, reference, metadata: metadata || {}, session }); }); return result; }
  catch (error) { if (duplicateKey(error)) { const existing = await col("wallet_ledger").findOne({ user_id: userId, reference: String(reference || ""), reason }); if (existing) return { ...walletResult(existing), alreadyApplied: true }; } throw error; }
  finally { await session.endSession(); }
}
export async function debitWallet({ userId, amount, reason = LEDGER_REASONS.PURCHASE, reference = "", metadata = {} }) {
  const value = assertPositiveAmount(amount), session = client.startSession(); let result;
  try { await session.withTransaction(async () => {
    const user = await col("users").findOneAndUpdate({ id: userId, wallet_balance: { $gte: value } }, { $inc: { wallet_balance: -value }, $set: { updated_at: nowIso() } }, { session, returnDocument: "after" });
    if (!user) { const current = await col("users").findOne({ id: userId }, { session }); if (!current) throw new Error("UNKNOWN_USER"); result = { ok: false, balance: Number(current.wallet_balance || 0) }; return; }
    const row = { id: id(), user_id: userId, kind: "debit", amount: value, balance_after: Number(user.wallet_balance), reason, reference: String(reference || ""), metadata: metadata || {}, created_at: nowIso() };
    await col("wallet_ledger").insertOne({ ...row, _id: row.id }, { session }); result = { ok: true, ...walletResult(row) };
  }); return result; } finally { await session.endSession(); }
}
export async function ledgerBalance(userId) {
  const pipeline = [
    { $match: { user_id: userId } },
    {
      $group: {
        _id: null,
        credits: { $sum: { $cond: [{ $eq: ["$kind", "credit"] }, "$amount", 0] } },
        debits: { $sum: { $cond: [{ $eq: ["$kind", "debit"] }, "$amount", 0] } },
      },
    },
  ];
  const [row] = await col("wallet_ledger").aggregate(pipeline).toArray();
  const credits = Number(row?.credits || 0), debits = Number(row?.debits || 0); return { credits, debits, balance: Math.round((credits - debits) * 100) / 100 };
}
export async function listLedgerEntries(userId, limit = 100) {
  const rows = await col("wallet_ledger").find({ user_id: userId }).sort(dateSort).limit(Math.max(1, Math.min(500, Number(limit) || 100))).toArray();
  return rows.map((r) => ({ id: r.id, kind: r.kind, amount: Number(r.amount), balanceAfter: Number(r.balance_after), reason: r.reason, reference: r.reference, metadata: parseJson(r.metadata, {}), createdAt: r.created_at }));
}

function normalizePayment(row) { if (!row) return null; return { id: row.id, reference: row.reference, userId: row.user_id, amount: Number(row.amount), currency: row.currency, status: row.status, providerStatus: row.provider_status, providerReference: row.provider_reference, checkoutUrl: row.checkout_url, creditedAt: row.credited_at, confirmedAt: row.confirmed_at ?? null, creditedAmount: row.credited_amount == null ? null : Number(row.credited_amount), failureReason: row.failure_reason, createdAt: row.created_at, updatedAt: row.updated_at }; }
export async function createPayment({ reference, userId, amount, currency, status = "PENDING", checkoutUrl = null }) {
  const now = nowIso(), row = { id: id(), reference, user_id: userId, amount: Math.round(Number(amount) * 100) / 100, currency, status, provider_status: null, provider_reference: null, checkout_url: checkoutUrl, credited_at: null, confirmed_at: null, credited_amount: null, failure_reason: null, created_at: now, updated_at: now };
  await col("payments").insertOne({ ...row, _id: row.id }); return normalizePayment(row);
}
export async function getPaymentByReference(reference) { return normalizePayment(await col("payments").findOne({ reference: String(reference || "") })); }
export async function getPaymentForUser(reference, userId) { return normalizePayment(await col("payments").findOne({ reference: String(reference || ""), user_id: userId })); }
export async function updatePayment(reference, patch) {
  const current = await col("payments").findOne({ reference }); if (!current) return null;
  const next = { status: current.credited_at ? "SUCCESS" : patch.status ?? current.status, provider_status: patch.providerStatus ?? current.provider_status ?? null, provider_reference: patch.providerReference ?? current.provider_reference ?? null, checkout_url: patch.checkoutUrl ?? current.checkout_url ?? null, failure_reason: patch.failureReason ?? null, confirmed_at: patch.confirmedAt ?? current.confirmed_at ?? null, updated_at: nowIso() };
  await col("payments").updateOne({ reference }, { $set: next }); return getPaymentByReference(reference);
}
export async function recordWebhookEvent({ provider, eventKey, payload }) {
  const row = { id: id(), provider, event_key: eventKey, payload: payload || {}, received_at: nowIso(), processed_at: null, outcome: null };
  try { await col("webhook_events").insertOne({ ...row, _id: row.id }); return { duplicate: false }; }
  catch (error) { if (duplicateKey(error)) return { duplicate: true }; throw error; }
}
export async function markWebhookProcessed(eventKey, outcome, provider = "neurapay") { await col("webhook_events").updateOne({ provider, event_key: eventKey }, { $set: { processed_at: nowIso(), outcome: String(outcome || "") } }); }
export async function clearWebhookEvent(eventKey, provider = "neurapay") { await col("webhook_events").deleteOne({ provider, event_key: eventKey }); }
export async function getWebhookEvent(eventKey, provider = "neurapay") { return first(await col("webhook_events").findOne({ provider, event_key: eventKey })); }

function normalizeVirtualAccount(row) { if (!row) return null; return { id: row.id, userId: row.user_id, provider: row.provider, mode: row.mode, accountNumber: row.account_number, bankName: row.bank_name, accountName: row.account_name, narration: row.narration, currency: row.currency, kind: row.kind, status: row.status, customerEmail: row.customer_email, orderRef: row.order_ref, txRef: row.tx_ref || null, providerReference: row.flw_ref, pendingRef: row.pending_ref, createdAt: row.created_at, updatedAt: row.updated_at }; }
function normalizeDeposit(row) {
  if (!row) return null; const balance = row.new_balance == null ? null : Number(row.new_balance);
  return { id: row.id, userId: row.user_id, provider: row.provider, mode: row.mode, transactionId: row.flw_transaction_id, providerReference: row.flw_ref, txRef: row.tx_ref, accountRef: row.account_ref, amount: Number(row.amount), currency: row.currency, status: row.status, providerStatus: row.provider_status, payerName: row.payer_name ?? null, narration: row.narration ?? null, failureReason: row.failure_reason ?? null, creditedAt: row.credited_at ?? null, reversedAt: row.reversed_at ?? null, previousBalance: balance === null ? null : Math.round((balance - Number(row.amount)) * 100) / 100, newBalance: balance, createdAt: row.created_at, updatedAt: row.updated_at };
}
export async function getVirtualAccountForUser(userId, { provider = "neurapay" } = {}) { return normalizeVirtualAccount(await col("virtual_accounts").findOne({ user_id: String(userId || ""), provider })); }
export async function getVirtualAccountByNumber(accountNumber, { provider = "neurapay" } = {}) { return normalizeVirtualAccount(await col("virtual_accounts").findOne({ provider, account_number: String(accountNumber || "") })); }
export async function getVirtualAccountByTransactionRef(txRef, { provider = "neurapay" } = {}) { const ref = String(txRef || "").trim(); return ref ? normalizeVirtualAccount(await col("virtual_accounts").findOne({ provider, tx_ref: ref })) : null; }
export async function claimVirtualAccountSlot({ userId, provider = "neurapay", mode = "live", customerEmail = "", pendingRef }) {
  const now = nowIso(), row = { id: id(), user_id: userId, provider, mode, account_number: "", bank_name: "", account_name: "", narration: "", currency: "NGN", kind: "PERMANENT", status: "PENDING", customer_email: String(customerEmail || "").toLowerCase(), order_ref: "", tx_ref: null, flw_ref: null, pending_ref: pendingRef, created_at: now, updated_at: now };
  try { await col("virtual_accounts").insertOne({ ...row, _id: row.id }); return { claimed: true, account: null }; }
  catch (error) { if (!duplicateKey(error)) throw error; return { claimed: false, account: await getVirtualAccountForUser(userId, { provider }) }; }
}
export async function reclaimVirtualAccountSlot(userId, { provider = "neurapay" } = {}) {
  const current = await getVirtualAccountForUser(userId, { provider }); if (!current || current.accountNumber) return { claimed: false, account: current };
  const result = await col("virtual_accounts").updateOne({ user_id: userId, provider, account_number: "" }, { $set: { status: "PENDING", pending_ref: `PN-${userId}-${Date.now()}`, updated_at: nowIso() } });
  return { claimed: result.modifiedCount > 0, account: await getVirtualAccountForUser(userId, { provider }) };
}
export async function saveVirtualAccountDetails(userId, details) {
  const provider = details.provider || "neurapay", current = await getVirtualAccountForUser(userId, { provider }); if (!current) return null;
  if (current.accountNumber && current.accountNumber !== details.accountNumber) return current;
  await col("virtual_accounts").updateOne({ user_id: userId, provider, $or: [{ account_number: "" }, { account_number: details.accountNumber }] }, { $set: { account_number: details.accountNumber, bank_name: details.bankName || "", account_name: details.accountName || "", narration: details.narration || "", kind: details.kind || "PERMANENT", status: details.status || "UNKNOWN", order_ref: details.orderRef || "", tx_ref: details.txRef || null, flw_ref: details.providerReference || null, pending_ref: null, updated_at: nowIso() } });
  return getVirtualAccountForUser(userId, { provider });
}
export async function markVirtualAccountFailure(userId, { provider = "neurapay" } = {}) { await col("virtual_accounts").updateOne({ user_id: userId, provider, account_number: "" }, { $set: { status: "FAILED", pending_ref: null, updated_at: nowIso() } }); return getVirtualAccountForUser(userId, { provider }); }
export function assertModeMatches(account, mode) { return Boolean(account) && account.mode === mode; }
export async function findUserForDeposit({ accountNumber, customerEmail, txRef, provider = "neurapay" }) {
  if (accountNumber) { const account = await getVirtualAccountByNumber(accountNumber, { provider }); if (account) return account; }
  if (txRef) { const account = await getVirtualAccountByTransactionRef(txRef, { provider }); if (account) return account; }
  if (customerEmail) return normalizeVirtualAccount(await col("virtual_accounts").findOne({ provider, customer_email: String(customerEmail).trim().toLowerCase() }));
  return null;
}

export async function creditWalletInSession(args, session) { return applyCredit({ ...args, amount: assertPositiveAmount(args.amount), reason: args.reason || LEDGER_REASONS.DEPOSIT, reference: args.reference || "", metadata: args.metadata || {}, session }); }
export async function recordConfirmedDeposit({ account, mode, provider = account?.provider || "neurapay", transactionId, amount, currency, providerStatus, txRef = "", providerReference = null, payerName = null, narration = null, eventKey = null }) {
  const value = assertPositiveAmount(amount), key = String(transactionId), now = nowIso(), session = client.startSession(); let result;
  try { await session.withTransaction(async () => {
    const deposits = col("deposits"); let existing = await deposits.findOne({ flw_transaction_id: key }, { session });
    if (existing && existing.provider !== provider) { result = { ok: false, reason: "TRANSACTION_PROVIDER_MISMATCH" }; return; }
    if (existing?.credited_at) { result = { ok: true, alreadyApplied: true, deposit: normalizeDeposit(existing), balance: null }; return; }
    if (existing && existing.user_id !== account.userId) { result = { ok: false, reason: "TRANSACTION_OWNER_MISMATCH" }; return; }
    if (!assertModeMatches(account, mode)) { result = { ok: false, reason: "MODE_MISMATCH" }; return; }
    if (String(account.currency).toUpperCase() !== String(currency || "").toUpperCase()) { result = { ok: false, reason: "CURRENCY_MISMATCH" }; return; }
    const row = { id: existing?.id || id(), user_id: account.userId, virtual_account_id: account.id, provider, mode, flw_transaction_id: key, flw_ref: providerReference, tx_ref: txRef, account_ref: account.accountNumber, amount: value, currency: String(currency || "NGN").toUpperCase(), status: "PENDING", provider_status: providerStatus, payer_name: payerName, narration, failure_reason: null, credited_at: null, webhook_event_key: eventKey, created_at: existing?.created_at || now, updated_at: now };
    await deposits.replaceOne({ flw_transaction_id: key }, { ...row, _id: row.id }, { upsert: true, session });
    const credit = await applyCredit({ userId: account.userId, amount: value, reason: LEDGER_REASONS.DEPOSIT, reference: `${provider === "flutterwave" ? "flw" : provider}:${transactionId}`, metadata: { provider, mode, transactionId, accountRef: account.accountNumber }, session });
    await deposits.updateOne({ flw_transaction_id: key, provider, credited_at: null }, { $set: { status: "CREDITED", credited_at: now, failure_reason: null, updated_at: now } }, { session });
    const saved = await deposits.findOne({ flw_transaction_id: key }, { session });
    result = { ok: true, alreadyApplied: credit.alreadyApplied, deposit: normalizeDeposit(saved), balance: credit.alreadyApplied ? null : credit.balance };
  }); return result; } finally { await session.endSession(); }
}
export async function recordUnconfirmedDeposit({ account, mode, provider = account?.provider || "neurapay", transactionId, amount = null, currency = null, status, providerStatus = null, reason = null, payerName = null, narration = null, eventKey = null }) {
  const key = String(transactionId ?? ""), deposits = col("deposits");
  const existing = key ? await deposits.findOne({ flw_transaction_id: key }) : null;
  if (existing) return existing.provider === provider && !existing.credited_at ? normalizeDeposit(existing) : null;
  if (!account) return null;
  const value = Number.isFinite(Number(amount)) && Number(amount) > 0 ? Math.round(Number(amount) * 100) / 100 : null; if (value === null) return null;
  const now = nowIso(), row = { id: id(), user_id: account.userId, virtual_account_id: account.id, provider, mode, flw_transaction_id: key || `unverified:${id()}`, flw_ref: null, tx_ref: key, account_ref: account.accountNumber, amount: value, currency: currency ? String(currency).toUpperCase() : account.currency, status, provider_status: providerStatus, payer_name: payerName, narration, failure_reason: reason, credited_at: null, webhook_event_key: eventKey, created_at: now, updated_at: now };
  try { await deposits.insertOne({ ...row, _id: row.id }); return normalizeDeposit(row); }
  catch (error) { if (!duplicateKey(error)) throw error; return normalizeDeposit(await deposits.findOne({ flw_transaction_id: key, provider })); }
}
async function depositWithBalance(row) {
  const reference = `${row.provider === "flutterwave" ? "flw" : row.provider}:${row.flw_transaction_id}`;
  const ledger = await col("wallet_ledger").findOne({ user_id: row.user_id, reference, reason: LEDGER_REASONS.DEPOSIT });
  return { ...row, new_balance: ledger?.balance_after ?? null };
}
export async function listDepositsForUser(userId, { limit = 20, offset = 0 } = {}) {
  const take = Math.min(Math.max(Number(limit) || 20, 1), 100), skip = Math.max(Number(offset) || 0, 0);
  const [rows, total] = await Promise.all([col("deposits").find({ user_id: String(userId) }).sort(dateSort).skip(skip).limit(take).toArray(), col("deposits").countDocuments({ user_id: String(userId) })]);
  return { deposits: await Promise.all(rows.map(async (r) => normalizeDeposit(await depositWithBalance(r)))), total, limit: take, offset: skip };
}
function boundedPage({ limit = 50, offset = 0 } = {}) { return { limit: Math.min(Math.max(Number.parseInt(limit, 10) || 50, 1), 100), offset: Math.max(Number.parseInt(offset, 10) || 0, 0) }; }
export async function listVirtualAccountsForAdmin({ search = "", limit, offset } = {}) {
  const page = boundedPage({ limit, offset }), q = String(search || "").trim(), rx = q ? new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") : null;
  const userIds = rx ? (await col("users").find({ $or: [{ name: rx }, { email: rx }] }, { projection: { id: 1 } }).toArray()).map((u) => u.id) : [];
  const filter = rx ? { $or: [{ account_number: rx }, { customer_email: rx }, { account_name: rx }, { user_id: { $in: userIds } }] } : {};
  const rows = await col("virtual_accounts").find(filter).sort(dateSort).skip(page.offset).limit(page.limit).toArray();
  const items = await Promise.all(rows.map(async (r) => { const user = await col("users").findOne({ id: r.user_id }); return { ...normalizeVirtualAccount(r), userName: user?.name, userEmail: user?.email }; }));
  return { items, total: await col("virtual_accounts").countDocuments(filter), ...page };
}
export async function listDepositsForAdmin({ status = "", search = "", limit, offset } = {}) {
  const page = boundedPage({ limit, offset }), state = String(status || "").trim().toUpperCase(), q = String(search || "").trim(), rx = q ? new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") : null;
  const userIds = rx ? (await col("users").find({ $or: [{ name: rx }, { email: rx }] }, { projection: { id: 1 } }).toArray()).map((u) => u.id) : null;
  const filter = { ...(state ? { status: state } : {}), ...(rx ? { $or: [{ flw_transaction_id: rx }, { tx_ref: rx }, { flw_ref: rx }, { user_id: { $in: userIds } }] } : {}) };
  const [rows, total] = await Promise.all([col("deposits").find(filter).sort(dateSort).skip(page.offset).limit(page.limit).toArray(), col("deposits").countDocuments(filter)]);
  const items = await Promise.all(rows.map(async (r) => { const [user, full] = await Promise.all([col("users").findOne({ id: r.user_id }), depositWithBalance(r)]); return { ...normalizeDeposit(full), userName: user?.name, userEmail: user?.email }; }));
  return { items, total, ...page };
}
export async function listWebhookEventsForAdmin({ limit, offset } = {}) {
  const page = boundedPage({ limit, offset }), [rows, total] = await Promise.all([col("webhook_events").find().sort({ received_at: -1 }).skip(page.offset).limit(page.limit).toArray(), col("webhook_events").countDocuments()]);
  return { items: rows.map((r) => ({ provider: r.provider, eventKey: r.event_key, payload: parseJson(r.payload, {}), receivedAt: r.received_at, processedAt: r.processed_at, outcome: r.outcome })), total, ...page };
}
export async function recordUnmatchedDeposit({ provider = "neurapay", mode, transactionId = null, amount = null, currency = null, accountRef = null, providerStatus = null, payerName = null, narration = null, reason = "UNMATCHED_ACCOUNT", eventKey = null }) {
  const now = nowIso(), depositId = id(), key = String(transactionId ?? "").trim() || `unmatched:${depositId}`;
  const row = { id: depositId, user_id: null, virtual_account_id: null, provider, mode, flw_transaction_id: key, flw_ref: null, tx_ref: "", account_ref: accountRef, amount: Number.isFinite(Number(amount)) && Number(amount) > 0 ? Math.round(Number(amount) * 100) / 100 : null, currency: currency ? String(currency).toUpperCase() : null, status: "REVIEW", provider_status: providerStatus, payer_name: payerName, narration, failure_reason: reason, credited_at: null, webhook_event_key: eventKey, created_at: now, updated_at: now };
  try { await col("deposits").insertOne({ ...row, _id: row.id }); return normalizeDeposit(row); }
  catch (error) { if (!duplicateKey(error)) throw error; return normalizeDeposit(await col("deposits").findOne({ flw_transaction_id: key })); }
}
export async function appendDepositTransactionIfMissing(userId, { transactionId, amount, date }) {
  if (!userId || !transactionId) return false;
  try { await appendUserTransaction(userId, { id: `deposit-${transactionId}`, type: "deposit", title: "Bank transfer deposit", amount, status: "SUCCESSFUL", path: "/deposit", reference: `flw:${transactionId}`, date, createdAt: Date.now() }); return true; }
  catch (error) { console.warn(`[db] could not append the deposit transaction for ${transactionId}: ${error?.message || error}`); return false; }
}
export async function listUncreditedDeposits({ limit = 50 } = {}) { const rows = await col("deposits").find({ provider: "neurapay", credited_at: null, status: { $in: ["PENDING", "REVIEW", "FAILED"] } }).sort({ created_at: 1 }).limit(Math.min(Math.max(Number(limit) || 50, 1), 200)).toArray(); return rows.map(normalizeDeposit); }
export async function getDepositByTransactionId(transactionId, { provider = "neurapay" } = {}) { return normalizeDeposit(await col("deposits").findOne({ flw_transaction_id: String(transactionId), provider })); }
export async function listUnmatchedDeposits({ limit = 50 } = {}) { const rows = await col("deposits").find({ user_id: null }).sort({ created_at: -1 }).limit(Math.min(Math.max(Number(limit) || 50, 1), 200)).toArray(); return rows.map(normalizeDeposit); }

export default db;
