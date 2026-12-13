"use strict";

const titleElement = document.querySelector("#newsTitle");
const dateElement = document.querySelector("#newsDate");
const excerptElement = document.querySelector("#newsExcerpt");
const bodyElement = document.querySelector("#newsBody");
const statusElement = document.querySelector("#newsStatus");

function formatNewsDate(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("ru-RU");
}

async function loadNews() {
  const id = new URLSearchParams(window.location.search).get("id");
  if (!id || !/^\d+$/.test(id)) {
    throw new Error("Не указан корректный номер новости.");
  }

  const response = await fetch(`/api/news/${encodeURIComponent(id)}`);
  const news = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(news.message || "Не удалось загрузить новость.");
  }

  titleElement.textContent = news.title;
  dateElement.textContent = formatNewsDate(news.published_at);
  excerptElement.textContent = news.excerpt || "";
  bodyElement.textContent = news.body || "Полный текст новости не добавлен.";
  document.title = `${news.title} — УК «Победа»`;
}

loadNews().catch((error) => {
  titleElement.textContent = "Новость недоступна";
  statusElement.hidden = false;
  statusElement.textContent = error.message;
  excerptElement.hidden = true;
  bodyElement.hidden = true;
});
