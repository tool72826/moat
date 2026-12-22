import type { BroadcastListResponse } from '../types/broadcast';

export async function fetchBroadcastArchive(): Promise<BroadcastListResponse> {
  const res = await fetch('/api/broadcast/list');
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.error || `Failed to load news broadcasts (${res.status})`);
  }
  return res.json();
}

export async function refreshLatestBroadcast(): Promise<BroadcastListResponse> {
  const res = await fetch('/api/broadcast/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.error || `Failed to refresh news broadcast (${res.status})`);
  }
  return res.json();
}
