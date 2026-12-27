/**
 * PostgreSQL advisory lock namespaces used across web + scripts.
 * (Namespaces are paired with an int4 user id for per-user locks; the
 * problem-import lock uses hashtextextended(slug, PROBLEM_LOCK_SEED) as a
 * single bigint key because a problem may not have an id before first import.)
 */
export const SUBMISSION_LOCK_NAMESPACE = 1001;
export const RUN_LOCK_NAMESPACE = 1002;
export const PROBLEM_IMPORT_LOCK_SEED = 1003;
/** Single bigint key serializing contest creation (overlap check + insert). */
export const CONTEST_CREATE_LOCK_ID = 1004;
