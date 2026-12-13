"use strict";

const documentsGrid = document.querySelector("#documentsGrid");
const documentsStatus = document.querySelector("#documentsStatus");

function createTextElement(tagName, text) {
  const element = document.createElement(tagName);
  element.textContent = text;
  return element;
}

function formatDate(value) {
  if (!value) return "Дата не указана";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? String(value)
    : date.toLocaleDateString("ru-RU");
}

function renderDocument(documentItem) {
  const card = document.createElement("article");
  card.className = "content-card document-card";

  const category = createTextElement("span", documentItem.category);
  category.className = "document-category";

  const title = createTextElement("h2", documentItem.title);
  const date = createTextElement("p", formatDate(documentItem.published_at));
  date.className = "document-date";

  card.append(category, title, date);

  if (documentItem.file_url) {
    const link = createTextElement("a", "Открыть документ ↗");
    link.href = documentItem.file_url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.className = "button button-outline document-link";
    card.append(link);
  } else {
    const note = createTextElement("p", "Файл пока не прикреплён.");
    note.className = "document-missing-file";
    card.append(note);
  }

  return card;
}

async function loadDocuments() {
  try {
    const response = await fetch("/api/documents");
    const data = await response.json().catch(() => []);

    if (!response.ok) {
      throw new Error(data.message || "Не удалось загрузить документы");
    }

    documentsGrid.replaceChildren();

    if (!Array.isArray(data) || data.length === 0) {
      documentsGrid.append(
        createTextElement("p", "Опубликованных документов пока нет.")
      );
      return;
    }

    documentsGrid.append(...data.map(renderDocument));
    documentsStatus.textContent = "";
  } catch (error) {
    documentsGrid.replaceChildren(
      createTextElement("p", "Не удалось загрузить документы. Попробуйте обновить страницу позже.")
    );
    documentsStatus.textContent = error.message;
  }
}

loadDocuments();
