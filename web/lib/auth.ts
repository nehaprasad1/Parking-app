import { createHash, randomBytes } from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { q, UserError } from "./db";
import { checkPassword, hashPassword } from "./password";

const COOKIE = "lotbuddy";
const DAYS = 14;
const sha = (t: string) => createHash("sha256").update(t).digest("hex");
export type User = { id: number; username: string; name: string; is_admin: boolean };

export const currentUser = cache(async (): Promise<User | null> => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const [u] = await q<User>(
    "select u.id, u.username, u.name, u.is_admin from logins l join users u on u.id = l.user_id where l.token_hash = $1 and l.expires_at > now()",
    [sha(token)]);
  return u ?? null;
});
export async function requireUser() {
  return (await currentUser()) ?? redirect("/login");
}
export async function requireAdmin() {
  const u = await requireUser();
  if (!u.is_admin) redirect("/park");
  return u;
}

export async function startSession(userId: number) {
  const token = randomBytes(32).toString("base64url");
  await q("delete from logins where expires_at < now()");
  await q("insert into logins values ($1, $2, now() + $3 * interval '1 day')", [sha(token), userId, DAYS]);
  (await cookies()).set(COOKIE, token, {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: DAYS * 86400,
  });
}
export async function endSession() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await q("delete from logins where token_hash = $1", [sha(token)]);
  jar.delete(COOKIE);
}

/** Allows a limited number of tries per key in 15 minutes. */
export async function limit(key: string, max: number) {
  await q("delete from attempts where at < now() - interval '15 minutes'");
  const [{ n }] = await q("select count(*)::int as n from attempts where key = $1", [key]);
  if (n >= max) throw new UserError("Too many tries. Wait 15 minutes and try again.");
  await q("insert into attempts (key) values ($1)", [key]);
}
export const visitorIp = async () => (await headers()).get("x-forwarded-for")?.split(",")[0].trim() || "local";

let dummy: Promise<string> | undefined;
export async function logIn(username: string, password: string) {
  const name = username.toLowerCase();
  await limit(`login:${name}`, 8);
  const [u] = await q("select id, pass_hash from users where username = $1", [name]);
  // Check a password either way, so timing does not reveal which usernames exist.
  const ok = await checkPassword(password, u?.pass_hash ?? (await (dummy ??= hashPassword("none"))));
  if (!u || !ok) throw new UserError("Wrong username or password.");
  await q("delete from attempts where key = $1", [`login:${name}`]);
  await startSession(u.id);
}
export async function createUser(f: { username: string; name: string; email: string; password: string }, admin = false) {
  const username = f.username.toLowerCase();
  if (!/^[a-z0-9._]{3,30}$/.test(username)) throw new UserError("Username: 3 to 30 letters, numbers, dots or underscores.");
  if (!/^\S+@\S+\.\S+$/.test(f.email)) throw new UserError("Check the email address.");
  if (f.password.length < 8) throw new UserError("Use a password with at least 8 characters.");
  const [u] = await q(
    "insert into users (username, name, email, pass_hash, is_admin) values ($1,$2,$3,$4,$5) on conflict do nothing returning id",
    [username, f.name, f.email.toLowerCase(), await hashPassword(f.password), admin]);
  if (!u) throw new UserError("That username or email is already used.");
  return u.id as number;
}
