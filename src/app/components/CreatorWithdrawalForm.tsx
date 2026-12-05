'use client';

import type { FormEvent } from 'react';
import { useState } from 'react';

export default function CreatorWithdrawalForm() {
  const [amount, setAmount] = useState('10');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function submitWithdrawal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/creator-rewards', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amountHbt: amount,
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      const result = await response.json().catch(() => null);
      setMessage(
        typeof result?.message === 'string'
          ? result.message
          : 'Could not submit the withdrawal request.',
      );
    } catch {
      setMessage('Could not submit the withdrawal request. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="creator-withdrawal-form" onSubmit={submitWithdrawal}>
      <label htmlFor="withdrawal-amount">Amount (HBT)</label>
      <input
        id="withdrawal-amount"
        name="amountHbt"
        inputMode="decimal"
        autoComplete="off"
        value={amount}
        onChange={(event) => setAmount(event.target.value)}
        required
      />
      <button type="submit" disabled={busy}>
        {busy ? 'Checking…' : 'Request withdrawal'}
      </button>
      {message && <p role="status">{message}</p>}
    </form>
  );
}
