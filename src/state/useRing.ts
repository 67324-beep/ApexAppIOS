import { useSyncExternalStore } from 'react';
import { ring, type RingSnapshot } from '../ble/RingConnection';

/** Live view of the ring connection (re-renders only when it changes). */
export function useRing(): RingSnapshot {
  return useSyncExternalStore(ring.subscribe, ring.getSnapshot, ring.getSnapshot);
}
