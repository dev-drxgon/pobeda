"use strict";

const $ = (selector) => document.querySelector(selector);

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
    throw new Error(data.message || `Ошибка запроса (${response.status})`);
  }

  return data;
}

function createTextElement(tagName, text) {
  const element = document.createElement(tagName);
  element.textContent = text;
  return element;
}

function setFormStatus(selector, message) {
  const status = $(selector);
  if (status) status.textContent = message;
}

function renderAccountInfo(user) {
  const accountInfo = $("#accountInfo");
  const authForms = $("#authForms");
  const accountNotice = $("#accountNotice");
  const residentPanel = $("#residentPanel");

  authForms.hidden = true;
  accountNotice.hidden = true;
  accountInfo.hidden = false;
  accountInfo.replaceChildren();

  const heading = createTextElement("h2", "Вы вошли в систему");
  const roleNames = {
    resident: "Житель",
    staff: "Сотрудник",
    admin: "Администратор"
  };
  const userDescription = createTextElement(
    "p",
    `${user.fullName} · ${user.email} · ${roleNames[user.role] || "Пользователь"}`
  );

  accountInfo.append(heading, userDescription);

  if (["admin", "staff"].includes(user.role)) {
    const adminLink = document.createElement("a");
    adminLink.className = "button button-primary";
    adminLink.href = "/admin.html";
    adminLink.textContent = "Открыть служебную панель";
    accountInfo.append(adminLink);
    residentPanel.hidden = true;
  } else {
    residentPanel.hidden = false;
  }

  const logoutButton = createTextElement("button", "Выйти");
  logoutButton.type = "button";
  logoutButton.className = "button button-outline account-logout";
  logoutButton.addEventListener("click", logout);
  accountInfo.append(logoutButton);
}

async function logout() {
  try {
    await api("/api/auth/logout", { method: "POST" });
    window.location.reload();
  } catch (error) {
    setFormStatus("#loginStatus", error.message);
  }
}

async function submitAuthForm(form, endpoint, statusSelector) {
  const payload = Object.fromEntries(new FormData(form).entries());
  setFormStatus(statusSelector, "Обработка…");

  try {
    const data = await api(endpoint, {
      method: "POST",
      body: JSON.stringify(payload)
    });

    setFormStatus(statusSelector, data.message);

    if (endpoint.endsWith("/login")) {
      renderAccountInfo(data.user);

      if (data.user.role === "resident") {
        // Вход без перезагрузки: подставляем имя и e-mail в форму обращения
        setupContactForm();
        await loadResidentData();
      }
    }

    if (endpoint.endsWith("/register")) {
      form.reset();
    }
  } catch (error) {
    const message = error.message === "Failed to fetch"
      ? "Сервер или база данных пока не настроены."
      : error.message;
    setFormStatus(statusSelector, message);
  }
}

const METER_LABELS = {
  cold_water: "Холодная вода",
  hot_water: "Горячая вода",
  electricity: "Электроэнергия",
  gas: "Газ"
};

const REQUEST_STATUS_LABELS = {
  new: "Новое",
  in_progress: "В работе",
  closed: "Выполнено"
};

// "2026-12-20T10:30" -> "20.12.2026, 10:30" (без пересчёта часовых поясов)
function formatVisit(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})$/.exec(value || "");
  return match ? `${match[3]}.${match[2]}.${match[1]}, ${match[4]}` : "";
}

function renderRequests(requests) {
  const list = $("#requestList");
  list.replaceChildren();

  if (!requests.length) {
    list.append(createTextElement("p", "Вы пока не отправляли обращений."));
    return;
  }

  requests.forEach((item) => {
    const card = document.createElement("article");
    card.className = "request-card";

    const head = document.createElement("div");
    head.className = "request-card-head";
    const title = createTextElement("strong", item.problem || "Обращение");
    const status = createTextElement("span", REQUEST_STATUS_LABELS[item.status] || item.status);
    status.className = `request-status is-${item.status}`;
    head.append(title, status);

    const place = [item.address, item.apartment ? `кв. ${item.apartment}` : ""]
      .filter(Boolean).join(", ");
    const visit = formatVisit(item.visit_at);
    const meta = createTextElement("p", [
      place,
      visit ? `Приехать: ${visit}` : "",
      `Отправлено: ${new Date(item.created_at).toLocaleString("ru-RU")}`
    ].filter(Boolean).join(" · "));
    meta.className = "request-meta";

    card.append(head, meta, createTextElement("p", item.message));
    list.append(card);
  });
}

function setActiveTab(tabId) {
  document.querySelectorAll("[data-account-panel]").forEach((panel) => {
    panel.hidden = panel.id !== tabId;
  });

  document.querySelectorAll("[data-tab-target]").forEach((button) => {
    const isActive = button.dataset.tabTarget === tabId;
    button.classList.toggle("is-active", isActive);
    button.setAttribute("aria-current", isActive ? "page" : "false");
  });
}

async function loadResidentData() {
  const accountSelect = $("#accountSelect");
  const accountsList = $("#residentAccounts");
  const readingForm = $("#readingForm");
  const readingHistory = $("#readingHistory");
  const residentMessage = $("#residentMessage");

  try {
    // Счета, показания и подписка приходят одним запросом.
    const { accounts, readings, subscription, requests } = await api("/api/resident/bootstrap");
    accountSelect.replaceChildren();
    accountsList.replaceChildren();

    if (!accounts.length) {
      residentMessage.textContent =
        "К вашему аккаунту пока не привязан лицевой счёт. Обратитесь в управляющую компанию для подтверждения данных.";
      readingForm.querySelector("button").disabled = true;
    } else {
      residentMessage.textContent = "Доступные лицевые счета";
      readingForm.querySelector("button").disabled = false;

      accounts.forEach((account) => {
        const option = createTextElement(
          "option",
          `${account.account_number} — ${account.address}`
        );
        option.value = account.id;
        accountSelect.append(option);

        const accountDescription = [
          account.account_number,
          account.address,
          account.area ? `${account.area} м²` : ""
        ].filter(Boolean).join(" · ");

        accountsList.append(createTextElement("p", accountDescription));
      });
    }

    readingHistory.replaceChildren();

    if (!readings.length) {
      readingHistory.textContent = "Переданных показаний пока нет.";
    } else {
      readings.forEach((reading) => {
        const date = new Date(reading.submitted_at).toLocaleString("ru-RU");
        const itemText = [
          reading.account_number,
          METER_LABELS[reading.meter_type] || reading.meter_type,
          Number(reading.reading).toLocaleString("ru-RU", { maximumFractionDigits: 3 }),
          date
        ].join(" · ");

        readingHistory.append(createTextElement("p", itemText));
      });
    }

    renderRequests(requests || []);

    $("#subscriptionForm").elements.emailEnabled.checked = Boolean(
      subscription.email_enabled
    );
    $("#subscriptionForm").elements.smsEnabled.checked = Boolean(
      subscription.sms_enabled
    );
  } catch (error) {
    residentMessage.textContent = error.message;
  }
}

$("#loginForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  submitAuthForm(form, "/api/auth/login", "#loginStatus");
});

$("#registerForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  submitAuthForm(form, "/api/auth/register", "#registerStatus");
});

$("#readingForm").addEventListener("submit", async (event) => {
  event.preventDefault();

  const form = event.currentTarget;
  const formData = Object.fromEntries(new FormData(form).entries());
  formData.accountId = Number(formData.accountId);
  formData.reading = Number(formData.reading);

  try {
    const result = await api("/api/resident/readings", {
      method: "POST",
      body: JSON.stringify(formData)
    });

    setFormStatus("#readingStatus", result.message);
    form.reset();
    await loadResidentData();
  } catch (error) {
    setFormStatus("#readingStatus", error.message);
  }
});

$("#subscriptionForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const formData = new FormData(form);

  try {
    const result = await api("/api/resident/subscription", {
      method: "PUT",
      body: JSON.stringify({
        emailEnabled: formData.has("emailEnabled"),
        smsEnabled: formData.has("smsEnabled")
      })
    });

    setFormStatus("#subscriptionStatus", result.message);
  } catch (error) {
    setFormStatus("#subscriptionStatus", error.message);
  }
});

document.querySelectorAll("[data-tab-target]").forEach((button) => {
  button.addEventListener("click", () => setActiveTab(button.dataset.tabTarget));
});

// Только список обращений, чтобы не сбросить несохранённые поля на других вкладках
$("#contactForm").addEventListener("message:sent", async () => {
  try {
    renderRequests(await api("/api/resident/messages"));
  } catch (error) {
    setFormStatus("#formStatus", `Обращение отправлено, но список не обновился: ${error.message}`);
  }
});

async function initializeAccountPage() {
  try {
    const data = await api("/api/auth/me");
    renderAccountInfo(data.user);

    if (data.user.role === "resident") {
      await loadResidentData();
    }
  } catch (error) {
    if (!error.message.includes("авторизация")) {
      setFormStatus("#loginStatus", error.message);
    }
  }
}

initializeAccountPage();
