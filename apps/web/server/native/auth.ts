import {
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";
import { createTransport } from "nodemailer";
import type { PoolClient } from "pg";
import { liveIdentity, service, tokenHash, transaction } from "./database";
import { encodePassword, passwordMatches } from "./password";
import { nativeOrigin, nativeSecret } from "./settings";

type Credentials = {
  email: string;
  password: string;
  options?: {
    captchaToken?: string;
    data?: { accepted_legal_version?: string };
  };
};
type Purpose = "signup" | "recovery";
type Cookie = {
  read: () => string | undefined;
  write: (value: string, ttl: number) => void;
};
type Mail = (email: string, code: string, purpose: Purpose) => Promise<void>;
type Identity = { id: string; email: string };
type Account = Identity & {
  encrypted_password: string | null;
  confirmed: boolean;
};
const invalid = {
  data: { user: null },
  error: { code: "invalid_credentials", status: 401 },
};
const unavailable = {
  data: { user: null },
  error: { code: "auth_unavailable", status: 503 },
};
const expires = 7 * 24 * 60 * 60;
const emailKey = (email: string) => email.trim().toLowerCase();

export const cookieName = () =>
  nativeOrigin().protocol === "https:"
    ? "__Host-zimage-session"
    : "zi-local-session";

async function sendMail(email: string, code: string, purpose: Purpose) {
  const url = new URL(process.env.ZIMAGE_SMTP_URL ?? "");
  const from = process.env.ZIMAGE_SMTP_FROM;
  if (
    url.protocol !== "smtps:" ||
    url.search ||
    !url.username ||
    !url.password ||
    !from
  )
    throw new Error("Mail disabled");
  const transport = createTransport({
    host: url.hostname,
    port: Number(url.port || 465),
    secure: true,
    tls: { minVersion: "TLSv1.2" },
    auth: {
      user: decodeURIComponent(url.username),
      pass: decodeURIComponent(url.password),
    },
    disableFileAccess: true,
    disableUrlAccess: true,
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 10000,
  });
  const title = purpose === "signup" ? "注册" : "重置密码";
  await transport.sendMail({
    from,
    to: email,
    subject: `ZImage ${title}验证码`,
    text: `你申请了 ZImage ${title}。验证码为 ${code}，10 分钟内有效，请勿转发。如果不是你本人操作，请忽略。`,
  });
}

async function captcha(token?: string) {
  const secret = process.env.ZIMAGE_TURNSTILE_SECRET;
  const site = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim();
  const origin = nativeOrigin();
  if (!site && !secret && origin.protocol === "http:") return null;
  const failed = (reason: string) => ({
    data: { user: null },
    error: {
      code: "captcha_failed",
      message: `captcha protection: request disallowed (${reason})`,
    },
  });
  if (!secret || !site) return failed("missing-input-secret");
  if (!token || token.length > 2048) return failed("invalid-input-response");
  try {
    const response = await fetch(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        body: new URLSearchParams({ secret, response: token }),
        signal: AbortSignal.timeout(5500),
        redirect: "error",
      },
    );
    if (!response.ok) return failed("internal-error");
    const proof = (await response.json()) as {
      success?: boolean;
      hostname?: string;
      "error-codes"?: string[];
    };
    if (proof.success && proof.hostname === origin.hostname) return null;
    return failed(
      proof["error-codes"]?.includes("invalid-input-secret")
        ? "invalid-input-secret"
        : "invalid-input-response",
    );
  } catch {
    return failed("internal-error");
  }
}

async function account(db: PoolClient, email: string, lock = false) {
  const { rows } = await db.query<Account>(
    `select u.id,u.email,u.encrypted_password,u.email_confirmed_at is not null as confirmed
      from auth.users u join public.account_profiles p on u.id=p.user_id and p.status='active'
      where lower(u.email)=$1 and u.deleted_at is null and not u.is_anonymous
      and (u.banned_until is null or u.banned_until<=now())${lock ? " for update of u" : ""}`,
    [emailKey(email)],
  );
  return rows[0];
}

function otpHash(id: string, purpose: Purpose, token: string) {
  return createHmac("sha256", nativeSecret("ZIMAGE_AUTH_KEY"))
    .update([id, purpose, token].join(":"))
    .digest("hex");
}

async function issue(
  db: PoolClient,
  user: Identity,
  purpose: "login" | "recovery" = "login",
) {
  const token = randomBytes(32).toString("base64url");
  await db.query(
    `insert into auth.sessions(user_id,token_hash,purpose,not_after)
    values ($1,$2,$3,now()+make_interval(secs=>$4))`,
    [user.id, tokenHash(token), purpose, purpose === "login" ? expires : 120],
  );
  return { user: { id: user.id, email: user.email }, token };
}

// A fresh instance is constructed per request. Recovery tokens stay inside
// that request and cannot be used as normal sessions, even by another route.
export function nativeAuth(cookie: Cookie, mail: Mail = sendMail) {
  let recovery: string | undefined;
  async function getUser() {
    const user = await transaction(service, (db) =>
      liveIdentity(db, cookie.read()),
    );
    return user
      ? { data: { user: { id: user.id, email: user.email } }, error: null }
      : invalid;
  }
  async function challenge(
    email: string,
    purpose: Purpose,
    captchaToken?: string,
    signup?: Credentials,
  ) {
    const denied = await captcha(captchaToken);
    if (denied) return denied;
    if (
      mail === sendMail &&
      (!process.env.ZIMAGE_SMTP_URL || !process.env.ZIMAGE_SMTP_FROM)
    )
      return unavailable;
    const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
    const password = signup ? await encodePassword(signup.password) : undefined;
    const target = await transaction(service, async (db) => {
      await db.query("select pg_advisory_xact_lock(hashtextextended($1,1))", [
        emailKey(email),
      ]);
      let user = await account(db, email, true);
      if (!user && signup) {
        const created = await db.query<Account>(
          `insert into auth.users(email,encrypted_password,raw_user_meta_data)
          values($1,$2,$3) on conflict do nothing returning id,email,false as confirmed`,
          [
            emailKey(email),
            password,
            {
              accepted_legal_version:
                signup.options?.data?.accepted_legal_version,
            },
          ],
        );
        user = created.rows[0];
      }
      if (!user || user.confirmed !== (purpose === "recovery")) return;
      if (signup && user.encrypted_password) {
        await db.query(
          "update auth.users set encrypted_password=$1 where id=$2",
          [password, user.id],
        );
      }
      const hash = otpHash(user.id, purpose, code);
      await db.query(
        `insert into auth.challenges(user_id,purpose,token_hash,expires_at)
        values($1,$2,$3,now()+interval '10 minutes') on conflict(user_id,purpose)
        do update set token_hash=excluded.token_hash,expires_at=excluded.expires_at,attempts=0`,
        [user.id, purpose, hash],
      );
      return { email: user.email, hash, id: user.id };
    });
    if (target) {
      try {
        await mail(target.email, code, purpose);
      } catch {
        await transaction(service, (db) =>
          db.query(
            "delete from auth.challenges where user_id=$1 and purpose=$2 and token_hash=$3",
            [target.id, purpose, target.hash],
          ),
        );
        return unavailable;
      }
    }
    return { data: {}, error: null };
  }
  return {
    getUser,
    async getClaims() {
      const result = await getUser();
      return result.error
        ? invalid
        : { data: { claims: { sub: result.data.user.id } }, error: null };
    },
    async signInWithPassword(input: Credentials) {
      const current = await transaction(service, (db) =>
        liveIdentity(db, cookie.read()),
      );
      const reauth =
        current &&
        emailKey(current.email) === emailKey(input.email) &&
        !input.options;
      if (!reauth) {
        const denied = await captcha(input.options?.captchaToken);
        if (denied) return denied;
      }
      const user = await transaction(service, (db) => account(db, input.email));
      const match = await passwordMatches(
        input.password,
        user?.encrypted_password,
      );
      if (!match || !user?.confirmed || !user.encrypted_password)
        return invalid;
      const session = await transaction(service, async (db) => {
        const fresh = await account(db, input.email, true);
        if (
          fresh?.id !== user.id ||
          !fresh.confirmed ||
          fresh.encrypted_password !== user.encrypted_password
        )
          return;
        if (reauth)
          return { user: { id: user.id, email: user.email }, token: null };
        return issue(db, user);
      });
      if (!session) return invalid;
      if (session.token) cookie.write(session.token, expires);
      return { data: { user: session.user }, error: null };
    },
    signUp: (input: Credentials) =>
      challenge(input.email, "signup", input.options?.captchaToken, input),
    resend: (input: { email: string; options?: { captchaToken?: string } }) =>
      challenge(input.email, "signup", input.options?.captchaToken),
    resetPasswordForEmail: (
      email: string,
      options: { captchaToken?: string },
    ) => challenge(email, "recovery", options.captchaToken),
    async verifyOtp(input: { email: string; token: string; type: Purpose }) {
      if (
        !["signup", "recovery"].includes(input.type) ||
        !/^\d{6}$/.test(input.token)
      )
        return invalid;
      const session = await transaction(service, async (db) => {
        const user = await account(db, input.email, true);
        if (!user || user.confirmed !== (input.type === "recovery")) return;
        const args = [user.id, input.type];
        const { rows } = await db.query<{ token_hash: string }>(
          `select token_hash from auth.challenges
          where user_id=$1 and purpose=$2 and expires_at>clock_timestamp() and attempts<5 for update`,
          args,
        );
        if (!rows[0]) return;
        if (
          !timingSafeEqual(
            Buffer.from(rows[0].token_hash),
            Buffer.from(otpHash(user.id, input.type, input.token)),
          )
        ) {
          await db.query(
            "update auth.challenges set attempts=attempts+1 where user_id=$1 and purpose=$2",
            args,
          );
          return;
        }
        await db.query(
          "delete from auth.challenges where user_id=$1 and purpose=$2",
          args,
        );
        if (input.type === "signup")
          await db.query(
            "update auth.users set email_confirmed_at=now() where id=$1",
            [user.id],
          );
        return issue(db, user, input.type === "signup" ? "login" : "recovery");
      });
      if (!session) return invalid;
      if (input.type === "recovery") recovery = session.token;
      else cookie.write(session.token, expires);
      return { data: { user: session.user }, error: null };
    },
    async updateUser({ password }: { password: string }) {
      const next = await encodePassword(password);
      const updated = await transaction(service, async (db) => {
        const token = recovery ?? cookie.read();
        const initial = await liveIdentity(db, token, !!recovery);
        if (!initial) return false;
        await db.query("select id from auth.users where id=$1 for update", [
          initial.id,
        ]);
        const current = await liveIdentity(db, token, !!recovery);
        if (!current) return false;
        await db.query(
          "update auth.users set encrypted_password=$1 where id=$2",
          [next, current.id],
        );
        await db.query("delete from auth.challenges where user_id=$1", [
          current.id,
        ]);
        await db.query(
          "delete from auth.sessions where user_id=$1 and ($2 or id<>$3)",
          [current.id, current.purpose === "recovery", current.session_id],
        );
        return true;
      });
      return updated ? { data: {}, error: null } : invalid;
    },
    async signOut({ scope }: { scope: "global" | "local" | "others" }) {
      const token = recovery ?? cookie.read();
      if (token)
        await transaction(service, async (db) => {
          await db.query(
            `delete from auth.sessions s using auth.sessions current_session
          where current_session.token_hash=$1 and s.user_id=current_session.user_id
          and ($2='global' or ($2='local' and s.id=current_session.id) or ($2='others' and s.id<>current_session.id))`,
            [tokenHash(token), scope],
          );
        });
      recovery = undefined;
      if (scope !== "others") cookie.write("", 0);
      return { error: null };
    },
  };
}

export async function deleteInactiveUser(userId: string) {
  return transaction(service, async (db) => {
    const result = await db.query(
      `delete from auth.users u using public.account_profiles p
      where u.id=$1 and p.user_id=u.id and p.status='deleting' returning u.id`,
      [userId],
    );
    if (result.rowCount) return { error: null };
    const existing = await db.query("select id from auth.users where id=$1", [
      userId,
    ]);
    return {
      error: { code: existing.rowCount ? "account_active" : "user_not_found" },
    };
  });
}
