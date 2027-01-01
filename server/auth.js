// ---------------------------------------------------------------------------
// Sign-in check. THIS IS THE MODULE TO REPLACE when AlMaarefa's own sign-in is connected.
//
// The rest of the server needs only one thing from it:
//     checkSignIn(db, identifier, password)  ->  { id }        the university ID of an account in SPGP
//                                            or  { reason }    "unknown-user" | "wrong-password" | "deactivated"
// A version for the university would ask the university's identity service instead of comparing the
// password here, and return the same { id }. The roles stay in the table `accounts`, so nothing else
// changes.
//
// Passwords are never stored. The table holds a scrypt hash with a salt of its own for each account.
// ---------------------------------------------------------------------------
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCallback);
const COST = { N: 16384, r: 8, p: 1 };
const KEY_LENGTH = 32;

/** "scrypt$16384$8$1$<salt>$<hash>" */
export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scrypt(String(password), salt, KEY_LENGTH, COST);
  return ["scrypt", COST.N, COST.r, COST.p, salt.toString("base64"), key.toString("base64")].join("$");
}

export async function verifyPassword(password, stored) {
  const [name, N, r, p, salt, hash] = String(stored || "").split("$");
  if (name !== "scrypt" || !hash) return false;
  const expected = Buffer.from(hash, "base64");
  const key = await scrypt(String(password), Buffer.from(salt, "base64"), expected.length, { N: Number(N), r: Number(r), p: Number(p) });
  return timingSafeEqual(key, expected);
}

// Compared when the account does not exist, so that the answer takes as long as for a real one.
const DUMMY = hashPassword(randomBytes(12).toString("hex"));

export async function checkSignIn(db, identifier, password) {
  const key = String(identifier ?? "").trim().toLowerCase();
  const [account] = await db.query("SELECT id, password_hash, active FROM accounts WHERE LOWER(id) = ? OR LOWER(username) = ? OR LOWER(email) = ? LIMIT 1", [key, key, key]);
  const ok = await verifyPassword(password ?? "", account ? account.password_hash : await DUMMY);
  if (!account) return { reason: "unknown-user" };
  if (!ok) return { reason: "wrong-password" };
  if (!account.active) return { reason: "deactivated" };
  return { id: account.id };
}
