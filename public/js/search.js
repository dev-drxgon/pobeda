"use strict";

const form = document.querySelector("#searchPageForm");
const input = document.querySelector("#searchQuery");
const summary = document.querySelector("#searchSummary");
const resultsContainer = document.querySelector("#searchResults");
const pagination = document.querySelector("#searchPagination");
const pageSize = 10;
let currentResults = [];
let currentQuery = "";
let currentPage = 1;

function appendHighlightedText(container, text, query) {
  const source = String(text || "");
  const normalizedSource = source.toLocaleLowerCase("ru-RU");
  const normalizedQuery = query.toLocaleLowerCase("ru-RU");
  let cursor = 0;
  let matchIndex = normalizedSource.indexOf(normalizedQuery);

  while (matchIndex !== -1) {
    container.append(document.createTextNode(source.slice(cursor, matchIndex)));

    const mark = document.createElement("mark");
    mark.textContent = source.slice(matchIndex, matchIndex + query.length);
    container.append(mark);

    cursor = matchIndex + query.length;
    matchIndex = normalizedSource.indexOf(normalizedQuery, cursor);
  }

  container.append(document.createTextNode(source.slice(cursor)));
}

function renderResult(item, query) {
  const article = document.createElement("article");
  article.className = "search-result-item";

  const type = document.createElement("span");
  type.className = "search-result-type";
  type.textContent = item.type;

  const title = document.createElement("h2");
  const link = document.createElement("a");
  link.href = item.url;
  appendHighlightedText(link, item.title, query);
  title.append(link);

  const excerpt = document.createElement("p");
  appendHighlightedText(excerpt, item.excerpt, query);

  article.append(type, title, excerpt);
  return article;
}

function renderPage() {
  const pageCount = Math.ceil(currentResults.length / pageSize);
  const start = (currentPage - 1) * pageSize;
  const pageItems = currentResults.slice(start, start + pageSize);

  resultsContainer.replaceChildren(
    ...pageItems.map((item) => renderResult(item, currentQuery))
  );
  pagination.replaceChildren();

  if (pageCount <= 1) return;

  const addPageButton = (label, page, isCurrent = false, disabled = false) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.className = isCurrent ? "is-current" : "";
    button.disabled = disabled;
    button.setAttribute("aria-label", `Страница ${page}`);
    if (isCurrent) button.setAttribute("aria-current", "page");
    button.addEventListener("click", () => {
      currentPage = page;
      renderPage();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
    pagination.append(button);
  };

  addPageButton("←", Math.max(1, currentPage - 1), false, currentPage === 1);

  for (let page = 1; page <= pageCount; page += 1) {
    if (pageCount > 7 && Math.abs(page - currentPage) > 2 && page !== 1 && page !== pageCount) {
      if (page === 2 || page === pageCount - 1) {
        const dots = document.createElement("span");
        dots.textContent = "…";
        pagination.append(dots);
      }
      continue;
    }
    addPageButton(String(page), page, page === currentPage);
  }

  addPageButton("→", Math.min(pageCount, currentPage + 1), false, currentPage === pageCount);
}

async function runSearch(query) {
  const normalizedQuery = query.trim();
  input.value = normalizedQuery;
  resultsContainer.replaceChildren();
  pagination.replaceChildren();
  currentResults = [];
  currentQuery = normalizedQuery;
  currentPage = 1;

  if (normalizedQuery.length < 2) {
    summary.textContent = "Введите не менее двух символов для поиска.";
    return;
  }

  summary.textContent = "Ищем по страницам сайта, новостям, документам и адресам домов…";

  try {
    const response = await fetch(`/api/search?q=${encodeURIComponent(normalizedQuery)}`);
    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.message || "Не удалось выполнить поиск");
    }

    if (!data.results.length) {
      summary.textContent = `По запросу «${normalizedQuery}» ничего не найдено.`;
      return;
    }

    const count = data.total;
    summary.textContent = `По запросу «${normalizedQuery}» найдено результатов: ${count}.`;
    currentResults = data.results;
    renderPage();
  } catch (error) {
    summary.textContent = error.message || "Ошибка поиска. Попробуйте позже.";
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const query = input.value.trim();
  const url = new URL(window.location.href);
  url.searchParams.set("q", query);
  window.history.pushState({}, "", url);
  runSearch(query);
});

const initialQuery = new URLSearchParams(window.location.search).get("q") || "";
if (initialQuery) runSearch(initialQuery);
