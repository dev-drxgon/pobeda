"use strict";

require("dotenv").config();

const express = require("express");
const path = require("path");
const fs = require("fs");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");

const db = require("./src/db");
const { cached, invalidate } = require("./src/cache");
const auth = require("./src/auth");

const app = express();
const publicDirectory = path.join(__dirname, "public");

// Сколько секунд публичные данные живут в кэше Vercel CDN и в памяти инстанса.
const PUBLIC_TTL_SEC = Number(process.env.PUBLIC_CACHE_SECONDS || 60);
const PUBLIC_TTL_MS = PUBLIC_TTL_SEC * 1000;

app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "1mb" }));

const limiterOptions = {
  standardHeaders: "draft-7",
  legacyHeaders: false
};

app.use(
  "/api",
  rateLimit({ ...limiterOptions, windowMs: 15 * 60 * 1000, limit: 600 })
);

const authLimiter = rateLimit({
  ...limiterOptions,
  windowMs: 15 * 60 * 1000,
  limit: 20,
  skipSuccessfulRequests: true,
  message: { message: "Слишком много попыток. Повторите позже." }
});

const messageLimiter = rateLimit({
  ...limiterOptions,
  windowMs: 15 * 60 * 1000,
  limit: 10,
  message: { message: "Слишком много обращений. Повторите позже." }
});


// Кэширование на хосте
app.use(
  express.static(publicDirectory, {
    extensions: ["html"],
    setHeaders(res, filePath) {
      const isAsset = /\.(?:png|jpe?g|webp|gif|svg|ico|woff2?|ttf)$/i.test(filePath);
      res.setHeader(
        "Cache-Control",
        isAsset
          ? "public, max-age=86400, s-maxage=604800"
          : "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400"
      );
    }
  })
);

// ---------------------------------------------------------------------------
// Вспомогательные функции
// ---------------------------------------------------------------------------

function logServerError(context, error) {
  console.error(`[${context}]`, {
    code: error?.code || "UNKNOWN",
    errno: error?.errno || null,
    sqlState: error?.sqlState || null,
    message: error?.message || "Unknown error",
    stack: process.env.NODE_ENV === "development" ? error?.stack : undefined
  });
}


 
 // Ловим ошибки, если БД перегружена, отвечаем 503, а не 500.
function route(context, failMessage, handler) {
  return async (req, res, next) => {
    try {
      await handler(req, res, next);
    } catch (error) {
      if (res.headersSent) return;
      logServerError(context, error);

      if (db.isBusyError(error)) {
        res.set("Retry-After", "3");
        return res.status(503).json({
          message: "Сервер сейчас перегружен. Повторите попытку через несколько секунд."
        });
      }

      res.status(500).json({ message: failMessage });
    }
  };
}

// По умолчанию ответы API не кэшируются; публичные маршруты переопределяют это.
app.use("/api", (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

function publicCache(res) {
  res.set(
    "Cache-Control",
    `public, max-age=0, s-maxage=${PUBLIC_TTL_SEC}, stale-while-revalidate=${PUBLIC_TTL_SEC * 5}`
  );
}

// Защита cookie-авторизации от межсайтовых запросов, меняющих данные.
function sameOriginGuard(req, res, next) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method) || !req.headers.origin) {
    return next();
  }

  try {
    const originHost = new URL(req.headers.origin).host;
    const requestHost = String(req.headers["x-forwarded-host"] || req.headers.host || "")
      .split(",")[0]
      .trim();

    if (!requestHost || originHost !== requestHost) {
      return res.status(403).json({
        message: "Запрос отклонён: источник не совпадает с сайтом"
      });
    }

    next();
  } catch (_error) {
    res.status(403).json({ message: "Некорректный источник запроса" });
  }
}

app.use("/api", sameOriginGuard);

// Проверка входа — без обращения к БД, а через cookie
function requireAuth(req, res, next) {
  const user = auth.currentUser(req);
  if (!user) {
    return res.status(401).json({ message: "Требуется авторизация" });
  }

  req.user = user;
  next();
}

function requireStaff(req, res, next) {
  requireAuth(req, res, () => {
    if (!["admin", "staff"].includes(req.user.role)) {
      return res.status(403).json({ message: "Недостаточно прав" });
    }
    next();
  });
}

function cleanText(value, maxLength) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLength);
}

function isValidEmail(value) {
  return /^\S+@\S+\.\S+$/.test(String(value || "").trim());
}

function isSafeDocumentUrl(value) {
  if (typeof value !== "string" || value.length > 500) return false;
  if (value.startsWith("/") && !value.startsWith("//")) return true;

  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch (_error) {
    return false;
  }
}

function isValidId(id) {
  return Number.isInteger(id) && id > 0;
}

function publicUser(user) {
  return {
    id: user.id,
    fullName: user.full_name,
    email: user.email,
    role: user.role
  };
}

// bcrypt — нативный модуль: подгружаем только когда он нужен
let bcryptModule = null;
const getBcrypt = () => (bcryptModule ||= require("bcrypt"));
let dummyHash = null;

// ---------------------------------------------------------------------------
// Кэшируемые публичные наборы данных (одна выборка из БД на все запросы)
// ---------------------------------------------------------------------------

const loadNews = () =>
  cached("news", PUBLIC_TTL_MS, () =>
    db.query(
      `SELECT id, title, excerpt, body, published_at
       FROM news
       WHERE is_published = 1
       ORDER BY published_at DESC
       LIMIT 100`
    )
  );

const loadHouses = () =>
  cached("houses", PUBLIC_TTL_MS, () =>
    db.query(
      `SELECT id, address, description
       FROM houses
       WHERE is_active = 1
       ORDER BY address`
    )
  );

const loadDocuments = () =>
  cached("documents", PUBLIC_TTL_MS, () =>
    db.query(
      `SELECT id, title, category, file_url, published_at
       FROM documents
       WHERE is_public = 1
       ORDER BY category, published_at DESC, title`
    )
  );

// ---------------------------------------------------------------------------
// Авторизация
// ---------------------------------------------------------------------------

app.post("/api/auth/register", authLimiter, route(
  "AUTH_REGISTER_ERROR",
  "Не удалось создать учётную запись",
  async (req, res) => {
    const { fullName, email, password } = req.body || {};
    const normalizedEmail = String(email || "").trim().toLowerCase();
    const normalizedName = cleanText(fullName, 150);
    const normalizedPassword = String(password || "");

    if (
      normalizedName.length < 2 ||
      normalizedEmail.length > 190 ||
      !isValidEmail(normalizedEmail) ||
      normalizedPassword.length < 8 ||
      normalizedPassword.length > 128
    ) {
      return res.status(400).json({
        message: "Укажите имя, корректный e-mail и пароль не короче 8 символов"
      });
    }

    // Хеширование идёт ДО обращения к БД: соединение не занято, пока считается bcrypt.
    const passwordHash = await getBcrypt().hash(normalizedPassword, 10);

    try {
      const result = await db.query(
        "INSERT INTO users (full_name, email, password_hash) VALUES (?, ?, ?)",
        [normalizedName, normalizedEmail, passwordHash]
      );

      res.status(201).json({
        message: "Учётная запись создана. Теперь можно войти.",
        userId: result.insertId
      });
    } catch (error) {
      if (error.code === "ER_DUP_ENTRY") {
        return res.status(409).json({
          message: "Пользователь с таким e-mail уже зарегистрирован"
        });
      }
      throw error;
    }
  }
));

app.post("/api/auth/login", authLimiter, route(
  "AUTH_LOGIN_ERROR",
  "Не удалось выполнить вход",
  async (req, res) => {
    const { email, password } = req.body || {};

    if (!email || !password) {
      return res.status(400).json({ message: "Введите e-mail и пароль" });
    }

    const rows = await db.query(
      `SELECT id, full_name, email, password_hash, role
       FROM users
       WHERE email = ?
       LIMIT 1`,
      [String(email).trim().toLowerCase()]
    );

    const user = rows[0];
    const bcrypt = getBcrypt();
    let passwordMatches = false;

    if (user) {
      passwordMatches = await bcrypt.compare(String(password), user.password_hash);
    } else {
      dummyHash ||= await bcrypt.hash("pobeda-dummy-password", 10);
      await bcrypt.compare(String(password), dummyHash);
    }

    if (!passwordMatches) {
      return res.status(401).json({ message: "Неверный e-mail или пароль" });
    }

    auth.setSessionCookie(res, user);
    res.json({ message: "Вход выполнен", user: publicUser(user) });
  }
));

app.get("/api/auth/me", (req, res) => {
  const user = auth.currentUser(req);

  if (!user) {
    return res.status(401).json({ message: "Требуется авторизация" });
  }

  res.json({ user: publicUser(user) });
});

app.post("/api/auth/logout", (_req, res) => {
  auth.clearSessionCookie(res);
  res.json({ message: "Вы вышли из личного кабинета" });
});

// ---------------------------------------------------------------------------
// Поиск по страницам и опубликованным данным сайта
// ---------------------------------------------------------------------------

function decodeHtmlText(value) {
  return String(value || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_m, code) => String.fromCodePoint(parseInt(code, 16)));
}

function extractPageText(html) {
  return decodeHtmlText(
    String(html)
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
      .replace(/<(nav|header|footer|form)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
      .replace(/<!--([\s\S]*?)-->/g, " ")
      .replace(/<[^>]+>/g, " ")
  ).replace(/\s+/g, " ").trim();
}

function makeSearchExcerpt(text, query, maxLength = 260) {
  const normalizedText = String(text || "").replace(/\s+/g, " ").trim();
  const position = normalizedText
    .toLocaleLowerCase("ru-RU")
    .indexOf(query.toLocaleLowerCase("ru-RU"));

  if (position < 0) return normalizedText.slice(0, maxLength);

  const start = Math.max(0, position - 90);
  const end = Math.min(normalizedText.length, position + query.length + 150);
  return `${start > 0 ? "…" : ""}${normalizedText.slice(start, end)}${end < normalizedText.length ? "…" : ""}`;
}

const SEARCH_PAGES = [
  ["index.html", "Главная страница", "/"],
  ["contacts.html", "Контакты", "/contacts.html"],
  ["documents.html", "Документы", "/documents.html"],
  ["tariffs.html", "Тарифы", "/tariffs.html"],
  ["regional-operator.html", "Региональный оператор", "/regional-operator.html"],
  ["capital-repair.html", "Капитальный ремонт", "/capital-repair.html"],
  ["passport-office.html", "Паспортный стол", "/passport-office.html"],
  ["fire-safety.html", "Пожарная безопасность", "/fire-safety.html"],
  ["house-rules.html", "Правила проживания", "/house-rules.html"],
  ["canopies.html", "Козырьки", "/canopies.html"],
  ["gas-equipment.html", "Газовое оборудование", "/gas-equipment.html"],
  ["privacy.html", "Политика конфиденциальности", "/privacy.html"]
];

// Тексты страниц читаются один раз
let pageIndex = null;
function getPageIndex() {
  if (pageIndex) return pageIndex;

  pageIndex = [];
  for (const [fileName, title, url] of SEARCH_PAGES) {
    const filePath = path.join(publicDirectory, fileName);
    if (!fs.existsSync(filePath)) continue;

    const text = extractPageText(fs.readFileSync(filePath, "utf8"));
    pageIndex.push({ title, url, text, lower: text.toLocaleLowerCase("ru-RU") });
  }
  return pageIndex;
}

app.get("/api/search", route(
  "SITE_SEARCH_ERROR",
  "Не удалось выполнить поиск по сайту",
  async (req, res) => {
    const query = cleanText(req.query.q, 100).replace(/\s+/g, " ");

    if (query.length < 2) {
      return res.status(400).json({ message: "Введите не менее двух символов для поиска" });
    }

    const needle = query.toLocaleLowerCase("ru-RU");
    const has = (...parts) =>
      parts.some((part) => String(part || "").toLocaleLowerCase("ru-RU").includes(needle));

    const results = [];

    getPageIndex().forEach((page) => {
      if (page.lower.includes(needle)) {
        results.push({
          type: "Страница",
          title: page.title,
          url: page.url,
          excerpt: makeSearchExcerpt(page.text, query)
        });
      }
    });

    // Данные берутся из тех же кэшей, что и главная страница — без отдельных запросов к БД.
    const [news, houses, documents] = await Promise.all([
      loadNews(),
      loadHouses(),
      loadDocuments()
    ]);

    news
      .filter((item) => has(item.title, item.excerpt, item.body))
      .slice(0, 30)
      .forEach((item) => {
        const content = [item.title, item.excerpt, item.body].filter(Boolean).join(". ");
        results.push({
          type: "Новость",
          title: item.title,
          url: `/news.html?id=${item.id}`,
          excerpt: makeSearchExcerpt(content, query)
        });
      });

    houses
      .filter((item) => has(item.address, item.description))
      .slice(0, 50)
      .forEach((item) => {
        const content = [item.address, item.description].filter(Boolean).join(". ");
        results.push({
          type: "Дом в управлении",
          title: item.address,
          url: "/#houses",
          excerpt: makeSearchExcerpt(content, query)
        });
      });

    documents
      .filter((item) => has(item.title, item.category))
      .slice(0, 30)
      .forEach((item) => {
        results.push({
          type: "Документ",
          title: item.title,
          url: item.file_url || "/documents.html",
          excerpt: makeSearchExcerpt(`${item.category}. ${item.title}`, query)
        });
      });

    publicCache(res);
    res.json({ query, total: results.length, results: results.slice(0, 100) });
  }
));

// ---------------------------------------------------------------------------
// Общедоступные данные сайта
// ---------------------------------------------------------------------------

app.get("/api/health", route("HEALTH_ERROR", "degraded", async (_req, res) => {
  try {
    await db.query("SELECT 1");
    res.json({ status: "ok", database: "connected" });
  } catch (error) {
    logServerError("HEALTH_DB_ERROR", error);
    res.status(503).json({ status: "degraded", database: "unavailable" });
  }
}));

app.get("/api/news", route("PUBLIC_NEWS_ERROR", "Не удалось загрузить новости", async (_req, res) => {
  const news = await loadNews();
  publicCache(res);
  res.json(news.slice(0, 20).map(({ body: _body, ...item }) => item));
}));

app.get("/api/news/:id", route(
  "PUBLIC_NEWS_DETAILS_ERROR",
  "Не удалось загрузить новость",
  async (req, res) => {
    const id = Number(req.params.id);

    if (!isValidId(id)) {
      return res.status(400).json({ message: "Некорректный ID новости" });
    }

    let item = (await loadNews()).find((row) => row.id === id);

    if (!item) {
      // Старая новость, которой нет в кэше последних 100.
      const rows = await db.query(
        `SELECT id, title, excerpt, body, published_at
         FROM news
         WHERE id = ? AND is_published = 1
         LIMIT 1`,
        [id]
      );
      item = rows[0];
    }

    if (!item) {
      return res.status(404).json({ message: "Новость не найдена" });
    }

    publicCache(res);
    res.json(item);
  }
));

app.get("/api/documents", route("PUBLIC_DOCUMENTS_ERROR", "Не удалось загрузить документы", async (_req, res) => {
  const documents = await loadDocuments();
  publicCache(res);
  res.json(documents);
}));

app.get("/api/houses", route("PUBLIC_HOUSES_ERROR", "Не удалось загрузить список домов", async (_req, res) => {
  const houses = await loadHouses();
  publicCache(res);
  res.json(houses);
}));

const PROBLEM_TYPES = [
  "Сантехника, протечка",
  "Электрика",
  "Отопление",
  "Лифт",
  "Кровля, фасад, подъезд",
  "Уборка, придомовая территория",
  "Домофон, двери, замки",
  "Другое"
];

const LOCAL_TIME_ZONE = "Asia/Yekaterinburg";

function nowInLocalZone() {
  return new Date().toLocaleString("sv-SE", { timeZone: LOCAL_TIME_ZONE });
}

// Изменение показа формата даты и времени
function parseVisitAt(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})$/.exec(String(value || "").trim());
  if (!match) return null;

  const [, y, mo, d, h, mi] = match.map(Number);
  const check = new Date(Date.UTC(y, mo - 1, d, h, mi));
  const isRealDate =
    check.getUTCFullYear() === y && check.getUTCMonth() === mo - 1 &&
    check.getUTCDate() === d && check.getUTCHours() === h && check.getUTCMinutes() === mi;

  return isRealDate ? `${match[1]}-${match[2]}-${match[3]} ${match[4]}:${match[5]}:00` : null;
}

app.post("/api/messages", messageLimiter, route(
  "MESSAGE_CREATE_ERROR",
  "Не удалось отправить обращение",
  async (req, res) => {
    const { name, email, phone, address, apartment, problem, visitAt, message } = req.body || {};
    const normalizedName = cleanText(name, 150);
    const normalizedEmail = cleanText(email, 190).toLowerCase();
    const normalizedPhone = cleanText(phone, 40);
    const normalizedAddress = cleanText(address, 255);
    const normalizedApartment = cleanText(apartment, 20);
    const normalizedProblem = cleanText(problem, 100);
    const normalizedMessage = cleanText(message, 5000);
    const visit = parseVisitAt(visitAt);

    if (
      normalizedName.length < 2 ||
      normalizedMessage.length < 5 ||
      (!normalizedEmail && !normalizedPhone) ||
      (normalizedEmail && !isValidEmail(normalizedEmail)) ||
      (normalizedPhone && normalizedPhone.length < 5)
    ) {
      return res.status(400).json({
        message: "Заполните имя, описание проблемы и телефон или e-mail"
      });
    }

    if (normalizedAddress.length < 5 || !normalizedApartment) {
      return res.status(400).json({ message: "Укажите адрес дома и номер квартиры" });
    }

    if (!PROBLEM_TYPES.includes(normalizedProblem)) {
      return res.status(400).json({ message: "Выберите тип проблемы из списка" });
    }

    if (!visit) {
      return res.status(400).json({ message: "Укажите дату и время, когда нужно приехать" });
    }

    if (visit < nowInLocalZone()) {
      return res.status(400).json({ message: "Дата и время визита не могут быть в прошлом" });
    }

    // Если жилец вошёл в личный кабинет, то привязываем обращение к нему,
    // чтобы оно появилось в его кабинете. Гость тоже может отправить обращение.
    const user = auth.currentUser(req);

    await db.query(
      `INSERT INTO messages
         (user_id, name, email, phone, address, apartment, problem, visit_at, message)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        user ? user.id : null,
        normalizedName,
        normalizedEmail || null,
        normalizedPhone || null,
        normalizedAddress,
        normalizedApartment,
        normalizedProblem,
        visit,
        normalizedMessage
      ]
    );

    res.status(201).json({
      message: user
        ? "Обращение принято. Следить за статусом можно в личном кабинете."
        : "Обращение принято. Спасибо!"
    });
  }
));

// ---------------------------------------------------------------------------
// Личный кабинет жителя
// ---------------------------------------------------------------------------

const SQL_RESIDENT_ACCOUNTS =
  `SELECT id, account_number, address, area
   FROM accounts WHERE user_id = ? ORDER BY address`;
const SQL_RESIDENT_READINGS =
  `SELECT mr.id, mr.meter_type, mr.reading, mr.submitted_at,
          a.account_number, a.address
   FROM meter_readings AS mr
   JOIN accounts AS a ON a.id = mr.account_id
   WHERE a.user_id = ?
   ORDER BY mr.submitted_at DESC
   LIMIT 100`;
const SQL_RESIDENT_SUBSCRIPTION =
  `SELECT email_enabled, sms_enabled
   FROM subscriptions WHERE user_id = ? LIMIT 1`;
const SQL_RESIDENT_MESSAGES =
  `SELECT id, address, apartment, problem, message, status, created_at,
          DATE_FORMAT(visit_at, '%Y-%m-%dT%H:%i') AS visit_at
   FROM messages WHERE user_id = ?
   ORDER BY created_at DESC, id DESC
   LIMIT 100`;

const DEFAULT_SUBSCRIPTION = { email_enabled: true, sms_enabled: false };

// Всё для личного кабинета — одним запросом и одним соединением.
app.get("/api/resident/bootstrap", requireAuth, route(
  "RESIDENT_BOOTSTRAP_ERROR",
  "Не удалось загрузить данные личного кабинета",
  async (req, res) => {
    const id = Number(req.user.id);
    const [accounts, readings, subscription, requests] = await db.query(
      [
        SQL_RESIDENT_ACCOUNTS,
        SQL_RESIDENT_READINGS,
        SQL_RESIDENT_SUBSCRIPTION,
        SQL_RESIDENT_MESSAGES
      ].join(";\n"),
      [id, id, id, id]
    );

    res.json({
      accounts,
      readings,
      subscription: subscription[0] || DEFAULT_SUBSCRIPTION,
      requests
    });
  }
));

app.get("/api/resident/messages", requireAuth, route(
  "RESIDENT_MESSAGES_ERROR",
  "Не удалось загрузить обращения",
  async (req, res) => {
    res.json(await db.query(SQL_RESIDENT_MESSAGES, [req.user.id]));
  }
));

app.get("/api/resident/accounts", requireAuth, route(
  "RESIDENT_ACCOUNTS_ERROR",
  "Не удалось загрузить лицевые счета",
  async (req, res) => {
    res.json(await db.query(SQL_RESIDENT_ACCOUNTS, [req.user.id]));
  }
));

app.get("/api/resident/readings", requireAuth, route(
  "RESIDENT_READINGS_ERROR",
  "Не удалось загрузить показания",
  async (req, res) => {
    res.json(await db.query(SQL_RESIDENT_READINGS, [req.user.id]));
  }
));

app.post("/api/resident/readings", requireAuth, route(
  "READING_CREATE_ERROR",
  "Не удалось сохранить показание",
  async (req, res) => {
    const body = req.body || {};
    const accountId = Number(body.accountId);
    const meterType = cleanText(body.meterType, 30);
    const reading = Number(body.reading);

    if (
      !isValidId(accountId) ||
      !["cold_water", "hot_water", "electricity", "gas"].includes(meterType) ||
      !Number.isFinite(reading) ||
      reading < 0 ||
      reading > 999999999
    ) {
      return res.status(400).json({
        message: "Проверьте лицевой счёт, тип счётчика и показание"
      });
    }

    // Проверка владельца счёта и вставка — одним запросом.
    const result = await db.query(
      `INSERT INTO meter_readings (account_id, meter_type, reading)
       SELECT id, ?, ? FROM accounts WHERE id = ? AND user_id = ?`,
      [meterType, reading, accountId, req.user.id]
    );

    if (!result.affectedRows) {
      return res.status(404).json({ message: "Лицевой счёт не найден" });
    }

    res.status(201).json({ message: "Показание сохранено" });
  }
));

app.get("/api/resident/subscription", requireAuth, route(
  "SUBSCRIPTION_GET_ERROR",
  "Не удалось загрузить настройки подписки",
  async (req, res) => {
    const rows = await db.query(SQL_RESIDENT_SUBSCRIPTION, [req.user.id]);
    res.json(rows[0] || DEFAULT_SUBSCRIPTION);
  }
));

app.put("/api/resident/subscription", requireAuth, route(
  "SUBSCRIPTION_PUT_ERROR",
  "Не удалось сохранить настройки",
  async (req, res) => {
    const body = req.body || {};

    await db.query(
      `INSERT INTO subscriptions (user_id, email_enabled, sms_enabled)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE
         email_enabled = VALUES(email_enabled),
         sms_enabled = VALUES(sms_enabled)`,
      [req.user.id, body.emailEnabled === true, body.smsEnabled === true]
    );

    res.json({ message: "Настройки подписки сохранены" });
  }
));

// ---------------------------------------------------------------------------
// Служебная панель для администраторов и сотрудников
// ---------------------------------------------------------------------------

const SQL_ADMIN_OVERVIEW =
  `SELECT (SELECT COUNT(*) FROM news) AS news,
          (SELECT COUNT(*) FROM documents) AS documents,
          (SELECT COUNT(*) FROM houses WHERE is_active = 1) AS houses,
          (SELECT COUNT(*) FROM messages WHERE status = 'new') AS newMessages`;
const SQL_ADMIN_NEWS =
  `SELECT id, title, excerpt, body, published_at, is_published
   FROM news ORDER BY created_at DESC LIMIT 200`;
const SQL_ADMIN_DOCUMENTS =
  `SELECT id, title, category, file_url, published_at, is_public
   FROM documents ORDER BY category, published_at DESC, title`;
const SQL_ADMIN_HOUSES =
  `SELECT id, address, description, is_active FROM houses ORDER BY address`;
const SQL_ADMIN_MESSAGES =
  `SELECT id, name, email, phone, address, apartment, problem, message, status, created_at,
          DATE_FORMAT(visit_at, '%Y-%m-%dT%H:%i') AS visit_at
   FROM messages ORDER BY created_at DESC LIMIT 200`;
const SQL_ADMIN_ACCOUNTS =
  `SELECT a.id, a.account_number, a.address, a.area, u.email, u.full_name
   FROM accounts AS a
   JOIN users AS u ON u.id = a.user_id
   ORDER BY a.address LIMIT 500`;

// Вся служебная панель — ОДИН запрос к серверу и ОДНО обращение к БД.
app.get("/api/admin/bootstrap", requireStaff, route(
  "ADMIN_BOOTSTRAP_ERROR",
  "Не удалось загрузить данные панели",
  async (req, res) => {
    const [stats, news, documents, houses, messages, accounts] = await db.query(
      [
        SQL_ADMIN_OVERVIEW,
        SQL_ADMIN_NEWS,
        SQL_ADMIN_DOCUMENTS,
        SQL_ADMIN_HOUSES,
        SQL_ADMIN_MESSAGES,
        SQL_ADMIN_ACCOUNTS
      ].join(";\n")
    );

    res.json({
      user: publicUser(req.user),
      stats: stats[0],
      news,
      documents,
      houses,
      messages,
      accounts
    });
  }
));

app.get("/api/admin/overview", requireStaff, route(
  "ADMIN_OVERVIEW_ERROR",
  "Не удалось загрузить сводку",
  async (_req, res) => {
    const rows = await db.query(SQL_ADMIN_OVERVIEW);
    res.json(rows[0]);
  }
));

app.get("/api/admin/news", requireStaff, route("ADMIN_NEWS_LIST_ERROR", "Не удалось загрузить новости", async (_req, res) => {
  res.json(await db.query(SQL_ADMIN_NEWS));
}));

app.post("/api/admin/news", requireStaff, route("NEWS_CREATE_ERROR", "Не удалось добавить новость", async (req, res) => {
  const body = req.body || {};
  const title = cleanText(body.title, 255);
  const excerpt = cleanText(body.excerpt, 1000);
  const text = cleanText(body.body, 20000);
  const isPublished = body.published === true;

  if (title.length < 3) {
    return res.status(400).json({ message: "Заголовок должен содержать не менее 3 символов" });
  }

  const result = await db.query(
    `INSERT INTO news (title, excerpt, body, published_at, is_published)
     VALUES (?, ?, ?, ?, ?)`,
    [title, excerpt || null, text || null, isPublished ? new Date() : null, isPublished]
  );

  invalidate("news");
  res.status(201).json({
    id: result.insertId,
    message: isPublished ? "Новость опубликована" : "Черновик новости сохранён"
  });
}));

app.put("/api/admin/news/:id", requireStaff, route("NEWS_UPDATE_ERROR", "Не удалось обновить новость", async (req, res) => {
  const body = req.body || {};
  const id = Number(req.params.id);
  const title = cleanText(body.title, 255);
  const excerpt = cleanText(body.excerpt, 1000);
  const text = cleanText(body.body, 20000);
  const isPublished = body.published === true;

  if (!isValidId(id) || title.length < 3) {
    return res.status(400).json({ message: "Некорректные данные новости" });
  }

  const result = await db.query(
    `UPDATE news
     SET title = ?, excerpt = ?, body = ?, is_published = ?,
         published_at = IF(?, COALESCE(published_at, ?), NULL)
     WHERE id = ?`,
    [title, excerpt || null, text || null, isPublished, isPublished, new Date(), id]
  );

  if (!result.affectedRows) {
    return res.status(404).json({ message: "Новость не найдена" });
  }

  invalidate("news");
  res.json({ message: isPublished ? "Новость опубликована" : "Изменения сохранены" });
}));

app.delete("/api/admin/news/:id", requireStaff, route("NEWS_DELETE_ERROR", "Не удалось удалить новость", async (req, res) => {
  const id = Number(req.params.id);

  if (!isValidId(id)) {
    return res.status(400).json({ message: "Некорректный ID" });
  }

  const result = await db.query("DELETE FROM news WHERE id = ?", [id]);

  if (!result.affectedRows) {
    return res.status(404).json({ message: "Новость не найдена" });
  }

  invalidate("news");
  res.json({ message: "Новость удалена" });
}));

function readDocumentBody(body) {
  return {
    title: cleanText(body.title, 255),
    category: cleanText(body.category, 100),
    fileUrl: cleanText(body.fileUrl, 500),
    publishedAt: cleanText(body.publishedAt, 10) || null,
    isPublic: body.isPublic === true
  };
}

function validateDocument(doc) {
  if (doc.title.length < 2 || !doc.category) {
    return "Укажите название документа и его категорию";
  }
  if (doc.fileUrl && !isSafeDocumentUrl(doc.fileUrl)) {
    return "Ссылка должна начинаться с https://, http:// или /";
  }
  if (doc.publishedAt && !/^\d{4}-\d{2}-\d{2}$/.test(doc.publishedAt)) {
    return "Некорректная дата документа";
  }
  return null;
}

app.get("/api/admin/documents", requireStaff, route("ADMIN_DOCUMENTS_LIST_ERROR", "Не удалось загрузить документы", async (_req, res) => {
  res.json(await db.query(SQL_ADMIN_DOCUMENTS));
}));

app.post("/api/admin/documents", requireStaff, route("DOCUMENT_CREATE_ERROR", "Не удалось добавить документ", async (req, res) => {
  const doc = readDocumentBody(req.body || {});
  const problem = validateDocument(doc);
  if (problem) return res.status(400).json({ message: problem });

  const result = await db.query(
    `INSERT INTO documents (title, category, file_url, published_at, is_public)
     VALUES (?, ?, ?, ?, ?)`,
    [doc.title, doc.category, doc.fileUrl || null, doc.publishedAt, doc.isPublic]
  );

  invalidate("documents");
  res.status(201).json({
    id: result.insertId,
    message: doc.isPublic ? "Документ добавлен и опубликован" : "Документ сохранён как скрытый"
  });
}));

app.put("/api/admin/documents/:id", requireStaff, route("DOCUMENT_UPDATE_ERROR", "Не удалось обновить документ", async (req, res) => {
  const id = Number(req.params.id);
  const doc = readDocumentBody(req.body || {});

  if (!isValidId(id)) {
    return res.status(400).json({ message: "Некорректные данные документа" });
  }

  const problem = validateDocument(doc);
  if (problem) return res.status(400).json({ message: problem });

  const result = await db.query(
    `UPDATE documents
     SET title = ?, category = ?, file_url = ?, published_at = ?, is_public = ?
     WHERE id = ?`,
    [doc.title, doc.category, doc.fileUrl || null, doc.publishedAt, doc.isPublic, id]
  );

  if (!result.affectedRows) {
    return res.status(404).json({ message: "Документ не найден" });
  }

  invalidate("documents");
  res.json({
    message: doc.isPublic ? "Документ обновлён и опубликован" : "Документ сохранён как скрытый"
  });
}));

app.delete("/api/admin/documents/:id", requireStaff, route("DOCUMENT_DELETE_ERROR", "Не удалось удалить документ", async (req, res) => {
  const id = Number(req.params.id);

  if (!isValidId(id)) {
    return res.status(400).json({ message: "Некорректный ID документа" });
  }

  const result = await db.query("DELETE FROM documents WHERE id = ?", [id]);

  if (!result.affectedRows) {
    return res.status(404).json({ message: "Документ не найден" });
  }

  invalidate("documents");
  res.json({ message: "Документ удалён" });
}));

app.get("/api/admin/houses", requireStaff, route("ADMIN_HOUSES_LIST_ERROR", "Не удалось загрузить дома", async (_req, res) => {
  res.json(await db.query(SQL_ADMIN_HOUSES));
}));

app.post("/api/admin/houses", requireStaff, route("HOUSE_CREATE_ERROR", "Не удалось добавить дом", async (req, res) => {
  const body = req.body || {};
  const address = cleanText(body.address, 255);
  const description = cleanText(body.description, 2000);

  if (address.length < 5) {
    return res.status(400).json({ message: "Укажите корректный адрес" });
  }

  try {
    const result = await db.query(
      "INSERT INTO houses (address, description) VALUES (?, ?)",
      [address, description || null]
    );

    invalidate("houses");
    res.status(201).json({ id: result.insertId, message: "Дом добавлен" });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ message: "Такой адрес уже есть в списке" });
    }
    throw error;
  }
}));

app.put("/api/admin/houses/:id", requireStaff, route("HOUSE_UPDATE_ERROR", "Не удалось обновить дом", async (req, res) => {
  const body = req.body || {};
  const id = Number(req.params.id);
  const address = cleanText(body.address, 255);
  const description = cleanText(body.description, 2000);
  const isActive = body.isActive !== false;

  if (!isValidId(id) || address.length < 5) {
    return res.status(400).json({ message: "Некорректные данные дома" });
  }

  try {
    const result = await db.query(
      "UPDATE houses SET address = ?, description = ?, is_active = ? WHERE id = ?",
      [address, description || null, isActive, id]
    );

    if (!result.affectedRows) {
      return res.status(404).json({ message: "Дом не найден" });
    }

    invalidate("houses");
    res.json({ message: "Дом обновлён" });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ message: "Такой адрес уже есть в списке" });
    }
    throw error;
  }
}));

app.delete("/api/admin/houses/:id", requireStaff, route("HOUSE_DELETE_ERROR", "Не удалось удалить дом", async (req, res) => {
  const id = Number(req.params.id);

  if (!isValidId(id)) {
    return res.status(400).json({ message: "Некорректный ID дома" });
  }

  const outcome = await db.run(async (q) => {
    const houses = await q("SELECT id, address FROM houses WHERE id = ? LIMIT 1", [id]);
    if (!houses.length) return { status: 404, message: "Дом не найден" };

    const accounts = await q(
      "SELECT COUNT(*) AS total FROM accounts WHERE address = ?",
      [houses[0].address]
    );

    if (Number(accounts[0].total) > 0) {
      return {
        status: 409,
        message: `Нельзя удалить дом: к адресу привязано лицевых счетов: ${accounts[0].total}. Сначала удалите или перенесите эти привязки.`
      };
    }

    await q("DELETE FROM houses WHERE id = ?", [id]);
    return { status: 200, message: "Дом удалён" };
  });

  if (outcome.status === 200) invalidate("houses");
  res.status(outcome.status).json({ message: outcome.message });
}));

app.get("/api/admin/accounts", requireStaff, route("ADMIN_ACCOUNTS_LIST_ERROR", "Не удалось загрузить привязки лицевых счетов", async (_req, res) => {
  res.json(await db.query(SQL_ADMIN_ACCOUNTS));
}));

app.post("/api/admin/accounts", requireStaff, route("ACCOUNT_CREATE_ERROR", "Не удалось привязать лицевой счёт", async (req, res) => {
  const body = req.body || {};
  const email = cleanText(body.email, 190).toLowerCase();
  const accountNumber = cleanText(body.accountNumber, 32);
  const address = cleanText(body.address, 255);
  const area = body.area === "" || body.area == null ? null : Number(body.area);

  if (
    !isValidEmail(email) ||
    accountNumber.length < 2 ||
    address.length < 5 ||
    (area !== null && (!Number.isFinite(area) || area <= 0 || area > 999999))
  ) {
    return res.status(400).json({
      message: "Проверьте e-mail, номер лицевого счёта, адрес и площадь"
    });
  }

  try {
    // Поиск пользователя и привязка — одним запросом.
    const result = await db.query(
      `INSERT INTO accounts (user_id, account_number, address, area)
       SELECT id, ?, ?, ? FROM users WHERE email = ? LIMIT 1`,
      [accountNumber, address, area, email]
    );

    if (!result.affectedRows) {
      return res.status(404).json({
        message: "Пользователь с таким e-mail не зарегистрирован"
      });
    }

    res.status(201).json({
      id: result.insertId,
      message: "Лицевой счёт привязан к учётной записи"
    });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ message: "Такой номер лицевого счёта уже существует" });
    }
    throw error;
  }
}));

app.delete("/api/admin/accounts/:id", requireStaff, route("ACCOUNT_DELETE_ERROR", "Не удалось удалить лицевой счёт", async (req, res) => {
  const id = Number(req.params.id);

  if (!isValidId(id)) {
    return res.status(400).json({ message: "Некорректный ID лицевого счёта" });
  }

  const result = await db.query("DELETE FROM accounts WHERE id = ?", [id]);

  if (!result.affectedRows) {
    return res.status(404).json({ message: "Лицевой счёт не найден" });
  }

  res.json({ message: "Лицевой счёт удалён. История его показаний также удалена." });
}));

app.get("/api/admin/messages", requireStaff, route("ADMIN_MESSAGES_LIST_ERROR", "Не удалось загрузить обращения", async (_req, res) => {
  res.json(await db.query(SQL_ADMIN_MESSAGES));
}));

app.patch("/api/admin/messages/:id", requireStaff, route("MESSAGE_UPDATE_ERROR", "Не удалось изменить статус", async (req, res) => {
  const id = Number(req.params.id);
  const status = (req.body || {}).status;

  if (!isValidId(id) || !["new", "in_progress", "closed"].includes(status)) {
    return res.status(400).json({ message: "Некорректный статус обращения" });
  }

  const result = await db.query("UPDATE messages SET status = ? WHERE id = ?", [status, id]);

  if (!result.affectedRows) {
    return res.status(404).json({ message: "Обращение не найдено" });
  }

  res.json({ message: "Статус обращения изменён" });
}));

app.get("/api", (_req, res) => {
  res.json({ name: "Победа УК API", version: "1.1.0" });
});

// ---------------------------------------------------------------------------
// Ошибки и «не найдено»
// ---------------------------------------------------------------------------

app.use("/api", (_req, res) => {
  res.status(404).json({ message: "Маршрут API не найден" });
});

app.use((_req, res) => {
  res.status(404).type("text/plain; charset=utf-8").send("Страница не найдена");
});

app.use((error, _req, res, _next) => {
  if (error.type === "entity.parse.failed") {
    return res.status(400).json({ message: "Некорректный JSON в запросе" });
  }
  if (error.type === "entity.too.large") {
    return res.status(413).json({ message: "Слишком большой запрос" });
  }

  logServerError("UNHANDLED_ERROR", error);
  res.status(500).json({ message: "Внутренняя ошибка сервера" });
});


// Запуск сервера
if (require.main === module) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => {
    console.log(`Сайт запущен: http://localhost:${port}`);
  });
}

module.exports = app;
