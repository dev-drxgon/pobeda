"use strict";

const mysql = require("mysql2/promise");

const IS_SERVERLESS =
  Boolean(process.env.VERCEL) || process.env.DB_RELEASE_AFTER_REQUEST === "true";

const MAX_ATTEMPTS = Number(process.env.DB_CONNECT_ATTEMPTS || 6);

// Ошибки, при которых имеет смысл подождать и подключиться заново.
const BUSY_CODES = new Set([
  "ER_CON_COUNT_ERROR",
  "ER_TOO_MANY_USER_CONNECTIONS",
  "ER_USER_LIMIT_REACHED",
  "ER_CONNECT_TOO_MANY_ERRORS"
]);
const TRANSIENT_CODES = new Set([
  "PROTOCOL_CONNECTION_LOST",
  "ECONNRESET",
  "ETIMEDOUT",
  "EPIPE",
  "ECONNREFUSED",
  "PROTOCOL_SEQUENCE_TIMEOUT"
]);

function isBusyError(error) {
  return Boolean(error) && (
    BUSY_CODES.has(error.code) ||
    [1040, 1203, 1226, 1129].includes(error.errno)
  );
}

function isRetryableConnectError(error) {
  return isBusyError(error) || TRANSIENT_CODES.has(error?.code);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function connectionConfig() {
  const { DB_HOST, DB_USER, DB_NAME } = process.env;

  if (!DB_HOST || !DB_USER || !DB_NAME) {
    const error = new Error(
      "Не заданы переменные окружения БД (DB_HOST, DB_USER, DB_PASSWORD, DB_NAME)"
    );
    error.code = "DB_NOT_CONFIGURED";
    throw error;
  }

  return {
    host: DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: DB_USER,
    password: process.env.DB_PASSWORD,
    database: DB_NAME,
    charset: "utf8mb4",

    connectTimeout: 6000,
    enableKeepAlive: true,
    multipleStatements: true,

    ssl: process.env.DB_SSL === "true"
      ? { rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== "false" }
      : undefined
  };
}

let connection = null;
let lastUsedAt = 0;
let busy = false;
const waiters = [];

async function openConnection() {
  const config = connectionConfig();
  let lastError;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const created = await mysql.createConnection(config);
      created.on("error", () => {
        if (connection === created) connection = null;
      });
      return created;
    } catch (error) {
      lastError = error;
      if (!isRetryableConnectError(error) || attempt === MAX_ATTEMPTS) break;

      await sleep(attempt * 200 + Math.floor(Math.random() * 150));
    }
  }

  throw lastError;
}

function dropConnection() {
  const old = connection;
  connection = null;
  if (old) {
    try { old.destroy(); } catch (_error) { /* уже закрыто */ }
  }
}

async function closeConnection() {
  const old = connection;
  connection = null;
  if (!old) return;

  try {
    // Ждем 300 мс, после рвем соединение
    await Promise.race([old.end(), sleep(300)]);
  } catch (_error) { /* ignore */ }
  try { old.destroy(); } catch (_error) { /* ignore */ }
}

function acquire() {
  if (!busy) {
    busy = true;
    return Promise.resolve();
  }
  return new Promise((resolve) => waiters.push(resolve));
}

async function release() {
  // Если очередь пуста, на хосте закрываем соединение до ответа клиенту.
  if (!waiters.length && IS_SERVERLESS) await closeConnection();

  if (waiters.length) waiters.shift()();
  else busy = false;
}


 // Выполняет несколько запросов на 1 соединении.
async function run(task) {
  await acquire();

  try {
    // Для постоянного соединения проверяем, что оно не устарело.
    if (connection && Date.now() - lastUsedAt > 20000) {
      try { await connection.ping(); } catch (_error) { dropConnection(); }
    }

    if (!connection) connection = await openConnection();
    const active = connection;

    const query = async (sql, params) => {
      try {
        const [result] = await active.query(sql, params);
        return result;
      } catch (error) {
        if (error.fatal) dropConnection();
        throw error;
      }
    };

    const result = await task(query);
    lastUsedAt = Date.now();
    return result;
  } finally {
    await release();
  }
}

function query(sql, params) {
  return run((q) => q(sql, params));
}

module.exports = { run, query, isBusyError };
