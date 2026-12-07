'use client';

import type { FormEvent } from 'react';
import { useState } from 'react';
import { useRouter } from 'next/navigation';

export default function CreatorWithdrawalForm({
  availableHbt,
  walletReady,
  payoutsEnabled,
  availableMeetsMinimum,
}: {
  availableHbt: string;
  walletReady: boolean;
  payoutsEnabled: boolean;
  availableMeetsMinimum: boolean;
}) {
  const [amount, setAmount] = useState('10');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const router = useRouter();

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
      if (response.ok || response.status === 202 || response.status === 502) {
        router.refresh();
      }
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
        max={availableHbt}
        aria-describedby="withdrawal-available-balance"
        required
      />
      <p id="withdrawal-available-balance">
        Available to withdraw: {availableHbt} HBT. Enter the withdrawal amount here;
        payouts go to your verified BHID wallet.
      </p>
      <button
        type="submit"
        disabled={busy || !walletReady || !payoutsEnabled || !availableMeetsMinimum}
      >
        {busy ? 'Checking…' : 'Request withdrawal'}
      </button>
      {message && <p role="status">{message}</p>}
    </form>
  );
}
