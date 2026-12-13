"use strict";

const menuToggle = document.querySelector("#menuToggle");
const navLinks = document.querySelector("#navLinks");

menuToggle?.addEventListener("click", () => {
  navLinks?.classList.toggle("open");
});

navLinks?.querySelectorAll("a").forEach((link) => {
  link.addEventListener("click", () => {
    navLinks.classList.remove("open");
  });
});

const contactForm = document.querySelector("#contactForm");
contactForm?.addEventListener("submit", async (event) => {
  event.preventDefault();

  const status = document.querySelector("#formStatus");
  const payload = Object.fromEntries(new FormData(contactForm).entries());
  status.textContent = "Отправка…";

  try {
    const response = await fetch("/api/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.message || "Ошибка отправки");
    }

    status.textContent = data.message;
    contactForm.reset();
  } catch (error) {
    status.textContent = error.message === "Failed to fetch"
      ? "Сервер пока не подключён. После настройки базы данных форма заработает."
      : error.message;
  }
});

// Динамические разделы получают данные из БД через публичное API.
async function loadFromApi(url, containerId, renderItem, emptyMessage) {
  const container = document.getElementById(containerId);
  if (!container) return;

  try {
    const response = await fetch(url);
    const data = await response.json().catch(() => []);

    if (!response.ok) {
      throw new Error(data.message || "Не удалось загрузить данные");
    }

    if (!Array.isArray(data) || data.length === 0) {
      const emptyState = document.createElement("p");
      emptyState.textContent = emptyMessage;
      container.replaceChildren(emptyState);
      return;
    }

    container.replaceChildren(...data.map(renderItem));
  } catch (_error) {
    const errorState = document.createElement("p");
    errorState.textContent = "Не удалось загрузить данные. Попробуйте обновить страницу позже.";
    container.replaceChildren(errorState);
  }
}

loadFromApi(
  "/api/houses",
  "houseGrid",
  (item) => {
    const element = document.createElement("div");
    element.textContent = item.address;
    return element;
  },
  "Сейчас нет домов, отображаемых на сайте."
);

loadFromApi("/api/news", "newsGrid", (item) => {
  const article = document.createElement("article");
  article.className = "news-card";

  const date = document.createElement("time");
  date.textContent = item.published_at
    ? new Date(item.published_at).toLocaleDateString("ru-RU")
    : "";

  const title = document.createElement("h3");
  title.textContent = item.title;

  const excerpt = document.createElement("p");
  excerpt.textContent = item.excerpt || "";

  const readMore = document.createElement("a");
  readMore.href = `/news.html?id=${encodeURIComponent(item.id)}`;
  readMore.textContent = "Читать полностью →";
  readMore.className = "text-link news-read-more";

  article.append(date, title, excerpt, readMore);
  return article;
}, "Опубликованных новостей пока нет.");
