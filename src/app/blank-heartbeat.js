/**
 * Whether a heartbeat status is the blank one the daemon says of a node it drops, just
 * after its NodeMonitorDeleted: never updated, no stream. Not a status of the node.
 */
export const isBlankHeartbeat = (status) => String(status?.updated_at ?? '').startsWith('0001-01-01') && !status.streams?.length;
