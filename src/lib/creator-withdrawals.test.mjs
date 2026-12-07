import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifySignatureStatus,
  failCreatorWithdrawal,
  reserveCreatorWithdrawal,
  WithdrawalRequestError,
} from './creator-withdrawals.ts';

function fakeDatabase(availableHbt) {
  const state = {
    account: {
      available: availableHbt,
      pending: '0',
      paid: '0',
    },
    withdrawals: [],
    transactions: [],
    nextId: 1,
  };
  let lockTail = Promise.resolve();

  function makeClient() {
    let unlock;
    const client = {
      async query(sql, params = []) {
        const query = sql.replace(/\s+/g, ' ').trim();
        if (query === 'BEGIN') return { rows: [] };
        if (query === 'COMMIT' || query === 'ROLLBACK') {
          if (unlock) {
            unlock();
            unlock = undefined;
          }
          return { rows: [] };
        }
        if (query.includes('FROM creator_reward_withdrawals') && query.includes('idempotency_key =')) {
          const row = state.withdrawals.find(
            (withdrawal) =>
              withdrawal.creator_id === String(params[0]) &&
              withdrawal.idempotency_key === params[1],
          );
          return { rows: row ? [{ ...row }] : [] };
        }
        if (query.includes('FROM creator_reward_accounts') && query.includes('FOR UPDATE')) {
          const previous = lockTail;
          lockTail = new Promise((resolve) => {
            unlock = resolve;
          });
          await previous;
          return { rows: [{ available_hbt: state.account.available }] };
        }
        if (query.includes('FROM creator_reward_withdrawals') && query.includes("status IN ('REQUESTED', 'PROCESSING', 'SUBMITTED')")) {
          const active = state.withdrawals.some(
            (withdrawal) =>
              withdrawal.creator_id === String(params[0]) &&
              ['REQUESTED', 'PROCESSING', 'SUBMITTED'].includes(withdrawal.status),
          );
          return { rows: active ? [{ exists: 1 }] : [] };
        }
        if (query.includes('COUNT(*)::integer AS request_count')) {
          return { rows: [{ request_count: 0 }] };
        }
        if (query.startsWith('INSERT INTO creator_reward_withdrawals')) {
          const row = {
            withdrawal_id: String(state.nextId++),
            creator_id: String(params[0]),
            amount_hbt: params[1],
            status: 'REQUESTED',
            destination_wallet: params[2],
            transaction_signature: null,
            signed_transaction: null,
            transaction_blockhash: null,
            last_valid_block_height: null,
            idempotency_key: params[3],
            failure_reason: null,
          };
          state.withdrawals.push(row);
          return { rows: [{ ...row }] };
        }
        if (query.startsWith('UPDATE creator_reward_accounts') && query.includes('available_hbt = available_hbt -')) {
          const amount = Number(params[1]);
          state.account.available = String(Number(state.account.available) - amount);
          state.account.pending = String(Number(state.account.pending) + amount);
          return { rows: [] };
        }
        if (query.startsWith('INSERT INTO creator_reward_transactions')) {
          state.transactions.push({ query, params });
          return { rows: [] };
        }
        if (query.startsWith('UPDATE creator_reward_withdrawals') && query.includes("SET status = 'PROCESSING'")) {
          const row = state.withdrawals.find((item) => item.withdrawal_id === params[0]);
          if (row && row.status === 'REQUESTED') row.status = 'PROCESSING';
          return { rows: [] };
        }
        if (query.includes('FROM creator_reward_withdrawals') && query.includes('FOR UPDATE')) {
          const row = state.withdrawals.find(
            (item) =>
              item.withdrawal_id === String(params[0]) &&
              item.creator_id === String(params[1]),
          );
          return { rows: row ? [{ ...row }] : [] };
        }
        if (query.includes('FROM creator_reward_accounts') && query.includes('WHERE creator_id = $1')) {
          return { rows: [{ exists: true }] };
        }
        if (query.startsWith('UPDATE creator_reward_withdrawals') && query.includes("SET status = 'FAILED'")) {
          const row = state.withdrawals.find((item) => item.withdrawal_id === params[0]);
          if (!row || !['REQUESTED', 'PROCESSING', 'SUBMITTED'].includes(row.status)) {
            return { rows: [] };
          }
          row.status = 'FAILED';
          row.failure_reason = params[1];
          return { rows: [{ withdrawal_id: row.withdrawal_id }] };
        }
        if (query.startsWith('UPDATE creator_reward_accounts') && query.includes('available_hbt = available_hbt +')) {
          const amount = Number(params[1]);
          state.account.available = String(Number(state.account.available) + amount);
          state.account.pending = String(Number(state.account.pending) - amount);
          return { rows: [] };
        }
        throw new Error(`Unexpected SQL in fake database: ${query}`);
      },
      release() {},
    };
    return client;
  }

  return {
    state,
    async connect() {
      return makeClient();
    },
  };
}

test('withdrawal minimum and amount validation reject invalid amounts before touching the database', async () => {
  const db = fakeDatabase('100');
  await assert.rejects(
    reserveCreatorWithdrawal('7', '9.999999999', 'wallet', crypto.randomUUID(), db),
    (error) => error instanceof WithdrawalRequestError && error.code === 'MINIMUM_NOT_MET',
  );
  await assert.rejects(
    reserveCreatorWithdrawal('7', '10.0000000001', 'wallet', crypto.randomUUID(), db),
    (error) => error instanceof WithdrawalRequestError && error.code === 'INVALID_AMOUNT',
  );
  assert.equal(db.state.withdrawals.length, 0);
});

test('an insufficient balance cannot be reserved', async () => {
  const db = fakeDatabase('9.999999999');
  await assert.rejects(
    reserveCreatorWithdrawal('7', '10', 'wallet', crypto.randomUUID(), db),
    (error) =>
      error instanceof WithdrawalRequestError &&
      error.code === 'INSUFFICIENT_BALANCE',
  );
  assert.equal(db.state.account.available, '9.999999999');
  assert.equal(db.state.withdrawals.length, 0);
});

test('concurrent withdrawals serialize on the account and do not spend the same balance', async () => {
  const db = fakeDatabase('15');
  const attempts = await Promise.allSettled([
    reserveCreatorWithdrawal('7', '10', 'wallet-a', crypto.randomUUID(), db),
    reserveCreatorWithdrawal('7', '10', 'wallet-b', crypto.randomUUID(), db),
  ]);
  assert.equal(attempts.filter((attempt) => attempt.status === 'fulfilled').length, 1);
  assert.equal(attempts.filter((attempt) => attempt.status === 'rejected').length, 1);
  assert.equal(db.state.account.available, '5');
  assert.equal(db.state.account.pending, '10');
  assert.equal(db.state.withdrawals.length, 1);
});

test('replaying the same idempotency key reserves funds only once', async () => {
  const db = fakeDatabase('20');
  const key = crypto.randomUUID();
  const [first, retry] = await Promise.all([
    reserveCreatorWithdrawal('7', '10', 'wallet', key, db),
    reserveCreatorWithdrawal('7', '10', 'wallet', key, db),
  ]);
  assert.equal(first.withdrawal.withdrawal_id, retry.withdrawal.withdrawal_id);
  assert.equal(db.state.account.available, '10');
  assert.equal(db.state.account.pending, '10');
  assert.equal(db.state.transactions.length, 1);
});

test('a definitive transfer failure restores reserved balance exactly once', async () => {
  const db = fakeDatabase('15');
  const { withdrawal } = await reserveCreatorWithdrawal(
    '7',
    '10',
    'wallet',
    crypto.randomUUID(),
    db,
  );
  const record = db.state.withdrawals[0];
  await failCreatorWithdrawal(record, 'ON_CHAIN_TRANSFER_FAILED', db);
  await failCreatorWithdrawal(record, 'ON_CHAIN_TRANSFER_FAILED', db);
  assert.equal(db.state.account.available, '15');
  assert.equal(db.state.account.pending, '0');
  assert.equal(db.state.withdrawals[0].status, 'FAILED');
  assert.equal(
    db.state.transactions.filter((transaction) =>
      transaction.query.includes('WITHDRAWAL_FAILED'),
    ).length,
    1,
  );
  assert.equal(withdrawal.status, 'REQUESTED');
});

test('submitted transaction signatures are reconciled without releasing uncertain funds', () => {
  assert.equal(classifySignatureStatus(null), 'PENDING');
  assert.equal(
    classifySignatureStatus({
      err: null,
      confirmationStatus: 'processed',
      confirmations: 1,
    }),
    'PENDING',
  );
  assert.equal(
    classifySignatureStatus({
      err: null,
      confirmationStatus: 'confirmed',
      confirmations: 2,
    }),
    'CONFIRMED',
  );
  assert.equal(
    classifySignatureStatus({
      err: { InstructionError: [1, 'Custom'] },
      confirmationStatus: 'confirmed',
      confirmations: 2,
    }),
    'FAILED',
  );
});
