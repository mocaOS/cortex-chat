// Keep MAX_UPLOAD_BYTES in sync with experimental.proxyClientMaxBodySize
// in next.config.ts. Next.js takes a human-readable string there; this
// constant is the byte-precise version used by the API and the client
// preflight check.
export const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;
export const MAX_UPLOAD_LABEL = "200 MB";

// Cortex v2's ingest daemon rejects single files larger than this before it
// even chunks them (`INGEST_MAX_FILE_BYTES = 20_000_000` in cortex-app — note
// the decimal cap, not 20 MiB). Keep the local preflight in sync so the user
// gets the precise reason instead of a generic upstream 413.
export const CORTEX_V2_MAX_FILE_BYTES = 20_000_000;
export const CORTEX_V2_MAX_FILE_LABEL = "20 MB";
