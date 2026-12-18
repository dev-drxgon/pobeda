"use strict";

const $ = (selector) => document.querySelector(selector);

let activeTabId = "overviewPanel";

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const error = new Error(data.message || `Ошибка запроса (${response.status})`);
    error.status = response.status;
    throw error;
  }

  return data;
}

function createElement(tagName, text = "") {
  const element = document.createElement(tagName);
  element.textContent = text;
  return element;
}

function createButton(text, className = "button button-outline") {
  const button = createElement("button", text);
  button.type = "button";
  button.className = className;
  return button;
}

function createCard(title, description) {
  const article = document.createElement("article");
  article.className = "admin-item";
  article.append(
    createElement("h3", title),
    createElement("p", description)
  );
  return article;
}

function showLoginMessage(message) {
  $("#loginStatus").textContent = message;
  $("#adminLogin").hidden = false;
  $("#adminApp").hidden = true;
}

function setActiveTab(tabId) {
  const targetPanel = document.getElementById(tabId);
  if (!targetPanel) return;

  activeTabId = tabId;

  document.querySelectorAll("[data-admin-panel]").forEach((panel) => {
    panel.hidden = panel.id !== tabId;
  });

  document.querySelectorAll("[data-tab-target]").forEach((button) => {
    const isActive = button.dataset.tabTarget === tabId;
    button.classList.toggle("is-active", isActive);
    button.setAttribute("aria-current", isActive ? "page" : "false");
  });
}

function renderOverview(stats) {
  const statsContainer = $("#stats");
  statsContainer.replaceChildren();

  const items = [
    ["Новостей", stats.news],
    ["Документов", stats.documents],
    ["Домов в управлении", stats.houses],
    ["Новых обращений", stats.newMessages]
  ];

  items.forEach(([label, value]) => {
    statsContainer.append(createCard(String(value), label));
  });
}

async function updateNews(item, changes) {
  await api(`/api/admin/news/${item.id}`, {
    method: "PUT",
    body: JSON.stringify({
      title: changes.title ?? item.title,
      excerpt: changes.excerpt ?? item.excerpt ?? "",
      body: changes.body ?? item.body ?? "",
      published: changes.published ?? Boolean(item.is_published)
    })
  });

  await loadAdmin();
}

function renderNews(news) {
  const newsList = $("#newsList");
  newsList.replaceChildren();

  if (!news.length) {
    newsList.append(createElement("p", "Новостей пока нет. Добавьте первую запись выше."));
    return;
  }

  news.forEach((item) => {
    const publicationStatus = item.is_published
      ? "Опубликована"
      : "Черновик — видна только сотрудникам";
    const description = [publicationStatus, item.excerpt || "Без краткого описания"]
      .join(" · ");
    const card = createCard(item.title, description);

    const fullTextDetails = document.createElement("details");
    fullTextDetails.className = "admin-full-text";
    const fullTextSummary = createElement("summary", "Показать полный текст");
    const fullText = createElement("p", item.body || "Полный текст не заполнен.");
    fullText.className = "news-full-body";
    fullTextDetails.append(fullTextSummary, fullText);
    card.append(fullTextDetails);

    const editButton = createButton("Редактировать");
    editButton.addEventListener("click", async () => {
      const title = prompt("Заголовок новости", item.title);
      if (title === null || !title.trim()) return;

      const excerpt = prompt("Краткое описание", item.excerpt || "");
      if (excerpt === null) return;

      const body = prompt("Полный текст новости", item.body || "");
      if (body === null) return;

      try {
        await updateNews(item, {
          title: title.trim(),
          excerpt,
          body
        });
      } catch (error) {
        alert(error.message);
      }
    });

    const publicationButton = createButton(
      item.is_published ? "Снять с публикации" : "Опубликовать",
      item.is_published ? "button button-outline" : "button button-primary"
    );
    publicationButton.addEventListener("click", async () => {
      const confirmation = item.is_published
        ? "Снять новость с публикации? Она останется в черновиках."
        : "Опубликовать эту новость на сайте?";

      if (!confirm(confirmation)) return;

      try {
        await updateNews(item, { published: !Boolean(item.is_published) });
      } catch (error) {
        alert(error.message);
      }
    });

    const deleteButton = createButton("Удалить");
    deleteButton.addEventListener("click", async () => {
      if (!confirm("Удалить новость без возможности восстановления?")) return;

      try {
        await api(`/api/admin/news/${item.id}`, { method: "DELETE" });
        await loadAdmin();
      } catch (error) {
        alert(error.message);
      }
    });

    card.append(editButton, publicationButton, deleteButton);
    newsList.append(card);
  });
}

function formatDocumentDate(value) {
  if (!value) return "Дата не указана";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? String(value)
    : date.toLocaleDateString("ru-RU");
}

function getDocumentDateInputValue(value) {
  if (!value) return "";

  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const day = String(value.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  return String(value).slice(0, 10);
}

async function updateDocument(item, changes) {
  await api(`/api/admin/documents/${item.id}`, {
    method: "PUT",
    body: JSON.stringify({
      title: changes.title ?? item.title,
      category: changes.category ?? item.category,
      fileUrl: changes.fileUrl ?? item.file_url ?? "",
      publishedAt: changes.publishedAt ?? getDocumentDateInputValue(item.published_at),
      isPublic: changes.isPublic ?? Boolean(item.is_public)
    })
  });

  await loadAdmin();
}

function renderDocuments(documents) {
  const list = $("#documentList");
  list.replaceChildren();

  if (!documents.length) {
    list.append(createElement("p", "Документов пока нет. Добавьте первую запись выше."));
    return;
  }

  documents.forEach((item) => {
    const status = item.is_public ? "Опубликован" : "Скрыт от посетителей";
    const details = [item.category, formatDocumentDate(item.published_at), status]
      .join(" · ");
    const card = createCard(item.title, details);

    if (item.file_url) {
      const link = createElement("a", "Открыть файл");
      link.href = item.file_url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.className = "text-link document-admin-link";
      card.append(link);
    } else {
      card.append(createElement("p", "Ссылка на файл не указана."));
    }

    const editButton = createButton("Редактировать");
    editButton.addEventListener("click", async () => {
      const title = prompt("Название документа", item.title);
      if (title === null || !title.trim()) return;

      const category = prompt("Категория документа", item.category);
      if (category === null || !category.trim()) return;

      const fileUrl = prompt("Ссылка на файл (можно оставить пустой)", item.file_url || "");
      if (fileUrl === null) return;

      const publishedAt = prompt(
        "Дата документа в формате ГГГГ-ММ-ДД (можно оставить пустой)",
        getDocumentDateInputValue(item.published_at)
      );
      if (publishedAt === null) return;

      try {
        await updateDocument(item, {
          title: title.trim(),
          category: category.trim(),
          fileUrl: fileUrl.trim(),
          publishedAt: publishedAt.trim()
        });
      } catch (error) {
        alert(error.message);
      }
    });

    const visibilityButton = createButton(
      item.is_public ? "Скрыть с сайта" : "Опубликовать",
      item.is_public ? "button button-outline" : "button button-primary"
    );
    visibilityButton.addEventListener("click", async () => {
      try {
        await updateDocument(item, { isPublic: !Boolean(item.is_public) });
      } catch (error) {
        alert(error.message);
      }
    });

    const deleteButton = createButton("Удалить");
    deleteButton.addEventListener("click", async () => {
      if (!confirm("Удалить документ без возможности восстановления?")) return;
      try {
        await api(`/api/admin/documents/${item.id}`, { method: "DELETE" });
        await loadAdmin();
      } catch (error) {
        alert(error.message);
      }
    });

    card.append(editButton, visibilityButton, deleteButton);
    list.append(card);
  });
}

function populateAccountAddressOptions(houses) {
  const select = $("#accountAddress");
  const previousValue = select.value;
  select.replaceChildren();

  const placeholder = createElement("option", houses.length
    ? "Выберите адрес дома"
    : "Сначала добавьте дом в разделе «Дома»");
  placeholder.value = "";
  placeholder.disabled = true;
  placeholder.selected = true;
  select.append(placeholder);

  houses
    .filter((house) => house.is_active)
    .forEach((house) => {
      const option = createElement("option", house.address);
      option.value = house.address;
      option.selected = house.address === previousValue;
      select.append(option);
    });

  select.disabled = !houses.some((house) => house.is_active);
}

function renderHouses(houses) {
  const houseList = $("#houseList");
  houseList.replaceChildren();

  if (!houses.length) {
    houseList.append(createElement("p", "Список домов пока пуст."));
    return;
  }

  houses.forEach((house) => {
    const card = createCard(
      house.address,
      house.is_active ? "Отображается на сайте" : "Скрыт с сайта"
    );
    const button = createButton(
      house.is_active ? "Скрыть с сайта" : "Вернуть на сайт"
    );

    button.addEventListener("click", async () => {
      try {
        await api(`/api/admin/houses/${house.id}`, {
          method: "PUT",
          body: JSON.stringify({
            address: house.address,
            description: house.description,
            isActive: !house.is_active
          })
        });
        await loadAdmin();
      } catch (error) {
        alert(error.message);
      }
    });

    const deleteButton = createButton("Удалить дом", "button button-outline button-danger");
    deleteButton.addEventListener("click", async () => {
      const confirmation = confirm(
        `Удалить дом «${house.address}»? Если к нему привязаны лицевые счета, сервер запретит удаление.`
      );
      if (!confirmation) return;

      try {
        await api(`/api/admin/houses/${house.id}`, { method: "DELETE" });
        await loadAdmin();
      } catch (error) {
        alert(error.message);
      }
    });

    card.append(button, deleteButton);
    houseList.append(card);
  });
}

function renderAccounts(accounts) {
  const accountList = $("#accountList");
  accountList.replaceChildren();

  if (!accounts.length) {
    accountList.append(createElement("p", "Привязанных лицевых счетов пока нет."));
    return;
  }

  accounts.forEach((account) => {
    const description = [
      account.full_name,
      account.email,
      account.area ? `${account.area} м²` : ""
    ].filter(Boolean).join(" · ");

    const card = createCard(
      `${account.account_number} · ${account.address}`,
      description
    );

    const deleteButton = createButton("Удалить лицевой счёт", "button button-outline button-danger");
    deleteButton.addEventListener("click", async () => {
      const confirmation = confirm(
        `Удалить лицевой счёт ${account.account_number}? Все показания, отправленные по этому счёту, также будут удалены. Аккаунт пользователя останется.`
      );
      if (!confirmation) return;

      try {
        await api(`/api/admin/accounts/${account.id}`, { method: "DELETE" });
        await loadAdmin();
      } catch (error) {
        alert(error.message);
      }
    });

    card.append(deleteButton);
    accountList.append(card);
  });
}

function renderMessages(messages) {
  const messageList = $("#messageList");
  messageList.replaceChildren();

  if (!messages.length) {
    messageList.append(createElement("p", "Новых обращений пока нет."));
    return;
  }

  const statusLabels = {
    new: "Новое",
    in_progress: "В работе",
    closed: "Закрыто"
  };
  const statusOptions = [
    ["new", "Новое"],
    ["in_progress", "В работе"],
    ["closed", "Закрыто"]
  ];

  messages.forEach((message) => {
    const visit = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})$/.exec(message.visit_at || "");
    const place = [message.address, message.apartment ? `кв. ${message.apartment}` : ""]
      .filter(Boolean).join(", ");
    const details = [
      message.problem ? `Проблема: ${message.problem}` : "",
      place ? `Адрес: ${place}` : "",
      visit ? `Приехать: ${visit[3]}.${visit[2]}.${visit[1]}, ${visit[4]}` : "",
      message.message,
      message.email,
      message.phone,
      new Date(message.created_at).toLocaleString("ru-RU")
    ].filter(Boolean).join(" · ");
    const card = createCard(
      `${message.name} · ${statusLabels[message.status] || message.status}`,
      details
    );
    const select = document.createElement("select");
    select.setAttribute("aria-label", `Статус обращения от ${message.name}`);

    statusOptions.forEach(([value, label]) => {
      const option = createElement("option", label);
      option.value = value;
      option.selected = message.status === value;
      select.append(option);
    });

    select.addEventListener("change", async () => {
      try {
        await api(`/api/admin/messages/${message.id}`, {
          method: "PATCH",
          body: JSON.stringify({ status: select.value })
        });
        await loadAdmin();
      } catch (error) {
        alert(error.message);
      }
    });

    card.append(select);
    messageList.append(card);
  });
}

async function loadAdmin() {
  // Все данные панели приходят одним запросом (один вызов функции и одно обращение к БД).
  const { user, stats, news, documents, houses, messages, accounts } =
    await api("/api/admin/bootstrap");

  $("#adminLogin").hidden = true;
  $("#adminApp").hidden = false;
  $("#staffName").textContent = user.fullName || user.email;
  $("#staffRole").textContent = user.role === "admin"
    ? "Администратор"
    : "Сотрудник";

  renderOverview(stats);
  renderNews(news);
  renderDocuments(documents);
  renderHouses(houses);
  populateAccountAddressOptions(houses);
  renderAccounts(accounts);
  renderMessages(messages);
  setActiveTab(activeTabId);
}

// Переключение разделов служебной панели без перехода на другие URL.
document.querySelectorAll("[data-tab-target]").forEach((button) => {
  button.addEventListener("click", () => {
    setActiveTab(button.dataset.tabTarget);
  });
});

$("#loginForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const formData = Object.fromEntries(new FormData(form).entries());

  try {
    await api("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(formData)
    });
    await loadAdmin();
  } catch (error) {
    showLoginMessage(error.message);
  }
});

$("#newsForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const formData = new FormData(form);
  const payload = Object.fromEntries(formData.entries());
  payload.published = formData.has("published");

  try {
    const result = await api("/api/admin/news", {
      method: "POST",
      body: JSON.stringify(payload)
    });

    form.reset();
    $("#newsStatus").textContent = result.message;
    await loadAdmin();
    setActiveTab("newsPanel");
  } catch (error) {
    $("#newsStatus").textContent = error.message;
  }
});

$("#documentForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const formData = new FormData(form);
  const payload = {
    title: String(formData.get("title") || "").trim(),
    category: String(formData.get("category") || "").trim(),
    fileUrl: String(formData.get("fileUrl") || "").trim(),
    publishedAt: String(formData.get("publishedAt") || "").trim(),
    isPublic: formData.has("isPublic")
  };

  try {
    const result = await api("/api/admin/documents", {
      method: "POST",
      body: JSON.stringify(payload)
    });

    form.reset();
    form.elements.isPublic.checked = true;
    $("#documentStatus").textContent = result.message;
    await loadAdmin();
    setActiveTab("documentsPanel");
  } catch (error) {
    $("#documentStatus").textContent = error.message;
  }
});

$("#houseForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;

  try {
    const result = await api("/api/admin/houses", {
      method: "POST",
      body: JSON.stringify(Object.fromEntries(new FormData(form)))
    });

    form.reset();
    $("#houseStatus").textContent = result.message;
    await loadAdmin();
    setActiveTab("housesPanel");
  } catch (error) {
    $("#houseStatus").textContent = error.message;
  }
});

$("#accountForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;

  try {
    const result = await api("/api/admin/accounts", {
      method: "POST",
      body: JSON.stringify(Object.fromEntries(new FormData(form)))
    });

    form.reset();
    $("#accountStatus").textContent = result.message;
    await loadAdmin();
    setActiveTab("accountsPanel");
  } catch (error) {
    $("#accountStatus").textContent = error.message;
  }
});

$("#logout").addEventListener("click", async () => {
  try {
    await api("/api/auth/logout", { method: "POST" });
    window.location.reload();
  } catch (error) {
    showLoginMessage(error.message);
  }
});

loadAdmin().catch((error) => {
  // 401 — просто не выполнен вход: показываем форму без сообщения об ошибке.
  if (error.status === 401) {
    showLoginMessage("");
    return;
  }

  if (error.status === 403) {
    showLoginMessage("У этой учётной записи нет доступа к служебной панели.");
    return;
  }

  showLoginMessage(error.message);
});
