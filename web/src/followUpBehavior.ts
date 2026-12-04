// How a message sent while a conversation is still working reaches it:
// "steer" cuts in at the next step, "queue" waits for the reply to finish.
// The choice is Aside's own setting (Follow-up behavior). Every send path in
// the relay asks here, the message box and voice mode alike, so none of them
// can quietly fall back to queueing.

export type FollowUpBehavior = 'queue' | 'steer';
export type Delivery = 'send' | 'steer' | 'queue';

export const FOLLOW_UP_PREFERENCES_PATH = '/api/native/workspace/preferences';
const STORAGE_KEY = 'aside-relay:follow-up-behavior';

let current: FollowUpBehavior = load();
let inFlight: Promise<void> | undefined;
const listeners = new Set<() => void>();

function storage(): Storage | undefined { return typeof localStorage === 'undefined' ? undefined : localStorage; }

// The last value read stays on this device, so a failed read never turns into "queue".
function load(): FollowUpBehavior {
  try { return storage()?.getItem(STORAGE_KEY) === 'steer' ? 'steer' : 'queue'; } catch { return 'queue'; }
}

/** Reads the setting out of the preferences document, or undefined when it says nothing usable. */
export function readFollowUpBehavior(value: unknown): FollowUpBehavior | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const raw = Reflect.get(value, 'followUpBehavior');
  return raw === 'steer' || raw === 'queue' ? raw : undefined;
}

export function getFollowUpBehavior(): FollowUpBehavior { return current; }

export function rememberFollowUpBehavior(next: FollowUpBehavior): void {
  if (next === current) return;
  current = next;
  try { storage()?.setItem(STORAGE_KEY, next); } catch { /* storage unavailable */ }
  listeners.forEach(listener => listener());
}

export function subscribeFollowUpBehavior(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Re-reads the setting. Callers share one request in flight; a failed read keeps the last known value. */
export function refreshFollowUpBehavior(request: (path: string) => Promise<Response>): Promise<void> {
  if (!inFlight) {
    inFlight = (async () => {
      try {
        const learned = readFollowUpBehavior(await (await request(FOLLOW_UP_PREFERENCES_PATH)).json());
        if (learned) rememberFollowUpBehavior(learned);
      } catch { /* Preserve the last known preference while disconnected. */ }
      finally { inFlight = undefined; }
    })();
  }
  return inFlight;
}

/** What a message sent right now will do. Messages already waiting keep their turn. */
export function deliveryFor(isRunning: boolean, queuedCount: number, behavior: FollowUpBehavior = current): Delivery {
  if (!isRunning && queuedCount === 0) return 'send';
  return isRunning && behavior === 'steer' ? 'steer' : 'queue';
}
