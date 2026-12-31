import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

// Bound the number of simultaneous memory-hard derivations on a shared host.
// Store the version in the hash so parameters can be upgraded independently.
let working = 0;
async function derive(password: string, salt: string): Promise<Buffer> {
  if (working >= 2) throw new Error("Password service busy");
  working++;
  try {
    return await new Promise<Buffer>((resolve, reject) =>
      scrypt(
        password,
        salt,
        32,
        { N: 16384, r: 8, p: 5, maxmem: 32 * 1024 * 1024 },
        (err, key) => (err ? reject(err) : resolve(key)),
      ),
    );
  } finally {
    working--;
  }
}

export async function encodePassword(password: string) {
  if ([...password].length < 8 || Buffer.byteLength(password) > 72)
    throw new Error("Invalid password");
  const salt = randomBytes(16).toString("hex");
  const key = await derive(password, salt);
  return `scrypt1:${salt}:${key.toString("hex")}`;
}

export async function passwordMatches(
  password: string,
  stored: string | null | undefined,
) {
  if (!password || Buffer.byteLength(password) > 72) return false;
  const parsed = /^scrypt1:([a-f0-9]{32}):([a-f0-9]{64})$/.exec(stored ?? "");
  const actual = await derive(password, parsed?.[1] ?? "0".repeat(32));
  return !!parsed && timingSafeEqual(actual, Buffer.from(parsed[2]!, "hex"));
}
