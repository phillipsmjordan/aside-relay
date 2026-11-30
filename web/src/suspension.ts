// Rules about the questions and approvals Aside hands to the relay.
// Kept free of browser APIs so it can be unit tested in Node.

/**
 * Aside refuses to take some answers from the relay: Mac app control, and anything tied to a
 * computer action. It accepts those only in its own app on the computer, or through Remote Control.
 */
export const MAC_ONLY_APPROVAL_MESSAGE = 'Aside only allows Mac app control to be approved in the Aside app on your Mac, or through Remote Control. You can deny it here.';

/** True for a question or approval Aside will refuse from the relay. */
export function isMacOnlySuspension(value: Record<string, unknown>): boolean {
  if (value.requestId) return true;
  if (value.kind !== 'approval') return false;
  const request = value.request;
  const scope = request && typeof request === 'object' ? Reflect.get(request, 'scope') : undefined;
  return !!scope && typeof scope === 'object' && Reflect.get(scope, 'type') === 'computer';
}
