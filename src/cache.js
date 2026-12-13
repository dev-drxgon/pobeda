"use strict";

 // Одинаковые одновременные запросы к БД объединяются в один
 // Если БД временно недоступна, отдаём последние известные данные.
 
const values = new Map(); 
const inflight = new Map();

async function cached(key, ttlMs, loader) {
  const entry = values.get(key);
  if (entry && entry.expiresAt > Date.now()) return entry.value;
  if (inflight.has(key)) return inflight.get(key);

  const promise = (async () => {
    try {
      const value = await loader();
      values.set(key, { value, expiresAt: Date.now() + ttlMs });
      return value;
    } catch (error) {
      if (entry) {
        // Если бд недоступна, то показываем прежние данные и пробуем снова через 10 с
        values.set(key, { value: entry.value, expiresAt: Date.now() + 10000 });
        return entry.value;
      }
      throw error;
    } finally {
      inflight.delete(key);
    }
  })();

  inflight.set(key, promise);
  return promise;
}

function invalidate(...keys) {
  keys.forEach((key) => values.delete(key));
}

module.exports = { cached, invalidate };
