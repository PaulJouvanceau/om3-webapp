/**
 * Whether an HTTP error may pass on its own, the request worth sending again: the
 * daemon failing (5xx, a 500 for a peer it does not reach, its daemon restarting), or
 * asked too often (429). Any other refusal (403, 404...) is the same asked again.
 *
 * @param {number} status
 * @returns {boolean}
 */
export const isPassingStatus = (status) => status >= 500 || status === 429;
