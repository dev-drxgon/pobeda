"use strict";

 // Сессии без обращения к бд, в cookie лежит подписанный токен
 // с данными пользователя и сроком действия.

const crypto = require("crypto");

const COOKIE_NAME = "pobeda_session";
const RESIDENT_TTL_SEC = 7 * 24 * 3600;
const STAFF_TTL_SEC = 12 * 3600; // у сотрудников сессия короче: права проверяются чаще

let warned = false;

function secret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;

  if (!warned) {
    warned = true;
    console.warn(
      "[AUTH] SESSION_SECRET не задан, задайте случайную строку от 32 символов "
    );
  }

  return crypto
    .createHash("sha256")
    .update(`pobeda|${process.env.DB_HOST}|${process.env.DB_USER}|${process.env.DB_PASSWORD}`)
    .digest("hex");
}

const b64url = (input) => Buffer.from(input).toString("base64url");
const sign = (body) =>
  crypto.createHmac("sha256", secret()).update(body).digest("base64url");

function ttlFor(role) {
  return role === "resident" ? RESIDENT_TTL_SEC : STAFF_TTL_SEC;
}

function createToken(user) {
  const payload = {
    id: user.id,
    n: user.full_name,
    e: user.email,
    r: user.role,
    exp: Math.floor(Date.now() / 1000) + ttlFor(user.role)
  };
  const body = b64url(JSON.stringify(payload));
  return `${body}.${sign(body)}`;
}

function verifyToken(token) {
  if (typeof token !== "string") return null;

  const [body, signature, extra] = token.split(".");
  if (!body || !signature || extra !== undefined) return null;

  const expected = Buffer.from(sign(body));
  const received = Buffer.from(signature);
  if (expected.length !== received.length) return null;
  if (!crypto.timingSafeEqual(expected, received)) return null;

  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!payload.exp || payload.exp < Date.now() / 1000) return null;
    return { id: payload.id, full_name: payload.n, email: payload.e, role: payload.r };
  } catch (_error) {
    return null;
  }
}

function readCookie(req, name) {
  const header = req.headers.cookie || "";
  const part = header.split(";").map((item) => item.trim())
    .find((item) => item.startsWith(`${name}=`));

  if (!part) return null;
  try { return decodeURIComponent(part.slice(name.length + 1)); }
  catch (_error) { return null; }
}

function currentUser(req) {
  return verifyToken(readCookie(req, COOKIE_NAME));
}

function cookieFlags() {
  return `HttpOnly; SameSite=Lax; Path=/${process.env.NODE_ENV === "production" ? "; Secure" : ""}`;
}

function setSessionCookie(res, user) {
  res.setHeader(
    "Set-Cookie",
    `${COOKIE_NAME}=${encodeURIComponent(createToken(user))}; ${cookieFlags()}; Max-Age=${ttlFor(user.role)}`
  );
}

function clearSessionCookie(res) {
  res.setHeader("Set-Cookie", `${COOKIE_NAME}=; ${cookieFlags()}; Max-Age=0`);
}

module.exports = { currentUser, setSessionCookie, clearSessionCookie };
