// The daemon sends nothing on a quiet stream, no keepalive: at the polyfill's default
// 45s of silence it closed the stream and opened it again, its replay read anew and
// an error logged. Its longest wait instead (it clamps to 5h); a connection lost is
// still told by the network failing the request.
export const EVENT_STREAM_HEARTBEAT_TIMEOUT = 18000000;
