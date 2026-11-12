// The ONE reading of a record's M as a time, for every JS reader of a domain record. Browser-safe, no dependency.
//
// Rust twin: `flx-wire/src/stamp.rs` (`MILLIS_CUT`, `is_millis`, `second`), which the node reads every M through. Why this file
// exists: the node divided a stamp above 1e11 by 1,000 (milliseconds), while the verifier here read `Number(M)` raw, so a seller
// who stamped a sale in milliseconds had the node move the name and every verifier refuse the chain as `MoveAfterLapse` for
// good (audit 2026-11-08, names-1). Both sides now read ONE rule, pinned by `dense-wire/resolvers/domain/stamp-vectors.tsv`
// (read by `src/domain_claims.rs` attack_names_1_c_* and `web/test/stamp.test.mjs`): add a case there, never to one side only.
//
// A domain record takes whole unix SECONDS. The node refuses a millisecond stamp at admission (`name_rent::millis_refusal`),
// and the verifier refuses a proof that holds one (`MillisecondStamp`), so the two never judge one entry differently.

/** Above this a stamp is milliseconds: 1e11 seconds is the year 5138, and 1e11 milliseconds is March 1973. */
export const MILLIS_CUT = 100_000_000_000;

/** Is the stamp `m` in milliseconds? Strictly above the cut, as `flx_wire::stamp::is_millis`. */
export function isMillis(m) {
  return m > MILLIS_CUT;
}

/** The second a stamp falls in: a millisecond stamp divided by 1,000 (floored), a second stamp as it is. */
export function second(m) {
  return isMillis(m) ? Math.floor(m / 1000) : m;
}

/** `[failure, missing, remedy]` for a domain record of `fqdn` stamped `m` in milliseconds (Rust `name_rent::millis_refusal`). */
export function millisRefusal(fqdn, m) {
  return [
    `the record for ${fqdn} is stamped M=${m}, which is milliseconds (above ${MILLIS_CUT}); a node would read it as second ${second(m)} and a verifier as second ${m}`,
    "M in whole unix seconds",
    "stamp the record with Math.floor(Date.now() / 1000) and sign it again",
  ];
}

/** The refusal as one Error: failure, Missing, To fix. */
export function millisError(fqdn, m) {
  const [failure, missing, remedy] = millisRefusal(fqdn, m);
  return new Error(`${failure}. Missing: ${missing}. To fix: ${remedy}.`);
}

/** A domain record's M in whole seconds. Throws (`millisError`) when it is in milliseconds. */
export function domainSecond(raw, fqdn = "a name") {
  const m = Number(raw.payload("M"));
  if (isMillis(m)) throw millisError(fqdn, m);
  return second(m);
}
