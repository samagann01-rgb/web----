const PIN = "1234";
const MAX_PIN_ATTEMPTS = 3;
const DENOMINATIONS = [5000, 2000, 1000, 500, 200];

const LIMITS = {
  minWithdraw: 200,
  maxWithdraw: 20000,
  dailyWithdraw: 30000,
  minDeposit: 100,
  maxDeposit: 50000,
  dailyDeposit: 100000
};

const STORAGE_KEY = "aurum-atm-v1";

const screen = document.getElementById("screen");
const keypad = document.getElementById("keypad");
const limitsEl = document.getElementById("limits");
const cassettesEl = document.getElementById("cassettes");
const cardSlot = document.getElementById("cardSlot");

const ui = {
  step: "pin",
  buffer: "",
  message: "",
  messageOk: false,
  receipt: null
};

function todayKey() {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

function defaultState() {
  return {
    balance: 85000,
    pinFails: 0,
    blocked: false,
    withdrawnToday: 0,
    depositedToday: 0,
    day: todayKey(),
    history: [],
    cassettes: { 5000: 12, 2000: 15, 1000: 20, 500: 30, 200: 40 }
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultState();
    const data = JSON.parse(raw);
    const state = { ...defaultState(), ...data, cassettes: { ...defaultState().cassettes, ...(data.cassettes || {}) } };
    if (state.day !== todayKey()) {
      state.day = todayKey();
      state.withdrawnToday = 0;
      state.depositedToday = 0;
    }
    return state;
  } catch {
    return defaultState();
  }
}

let state = loadState();

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function money(value) {
  return new Intl.NumberFormat("ru-RU").format(value) + " сом";
}

function formatWhen(iso) {
  return new Intl.DateTimeFormat("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  }).format(new Date(iso));
}

function remainingWithdraw() {
  return Math.max(0, LIMITS.dailyWithdraw - state.withdrawnToday);
}

function remainingDeposit() {
  return Math.max(0, LIMITS.dailyDeposit - state.depositedToday);
}

function atmCash() {
  return DENOMINATIONS.reduce((sum, note) => sum + note * state.cassettes[note], 0);
}

function setMessage(text, ok = false) {
  ui.message = text;
  ui.messageOk = ok;
}

function go(step) {
  ui.step = step;
  ui.buffer = "";
  ui.receipt = null;
  ui.message = "";
  render();
}

function parseAmount(raw) {
  if (!/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value <= 0) return null;
  return value;
}

function planDispense(amount) {
  const left = { ...state.cassettes };
  const plan = {};
  let rest = amount;
  for (const note of DENOMINATIONS) {
    const count = Math.min(left[note], Math.floor(rest / note));
    if (count > 0) {
      plan[note] = count;
      left[note] -= count;
      rest -= count * note;
    }
  }
  if (rest !== 0) return null;
  return { plan, cassettes: left };
}

function pushHistory(entry) {
  state.history.unshift({
    id: Date.now(),
    at: new Date().toISOString(),
    ...entry
  });
  state.history = state.history.slice(0, 30);
}

function checkPin() {
  if (state.blocked) return;
  if (ui.buffer.length !== 4) {
    setMessage("PIN-код состоит из 4 цифр.");
    render();
    return;
  }
  if (ui.buffer === PIN) {
    state.pinFails = 0;
    saveState();
    go("menu");
    return;
  }
  state.pinFails += 1;
  ui.buffer = "";
  if (state.pinFails >= MAX_PIN_ATTEMPTS) {
    state.blocked = true;
    saveState();
    setMessage("Карта заблокирована: три неверных PIN.");
    ui.step = "blocked";
    render();
    return;
  }
  const left = MAX_PIN_ATTEMPTS - state.pinFails;
  saveState();
  setMessage(`Неверный PIN. Осталось попыток: ${left}.`);
  render();
}

function withdraw() {
  const amount = parseAmount(ui.buffer);
  if (amount === null) {
    setMessage("Введите сумму снятия.");
    render();
    return;
  }
  if (amount < LIMITS.minWithdraw) {
    setMessage(`Минимальная сумма — ${money(LIMITS.minWithdraw)}.`);
    render();
    return;
  }
  if (amount > LIMITS.maxWithdraw) {
    setMessage(`За одну операцию можно снять не больше ${money(LIMITS.maxWithdraw)}.`);
    render();
    return;
  }
  if (amount > remainingWithdraw()) {
    setMessage(`Суточный лимит исчерпан. Доступно сегодня: ${money(remainingWithdraw())}.`);
    render();
    return;
  }
  if (amount > state.balance) {
    setMessage("Недостаточно средств на счёте.");
    render();
    return;
  }
  const dispense = planDispense(amount);
  if (!dispense) {
    setMessage("Банкомат не может выдать эту сумму имеющимися купюрами: 200, 500, 1000, 2000, 5000.");
    render();
    return;
  }

  state.balance -= amount;
  state.withdrawnToday += amount;
  state.cassettes = dispense.cassettes;
  pushHistory({ type: "withdraw", amount, balance: state.balance });
  saveState();
  ui.receipt = { title: "Наличные выданы", amount, plan: dispense.plan, balance: state.balance };
  ui.step = "receipt";
  ui.buffer = "";
  ui.message = "";
  render();
}

function deposit() {
  const amount = parseAmount(ui.buffer);
  if (amount === null) {
    setMessage("Введите сумму внесения.");
    render();
    return;
  }
  if (amount % 100 !== 0) {
    setMessage("Сумма внесения должна быть кратна 100.");
    render();
    return;
  }
  if (amount < LIMITS.minDeposit) {
    setMessage(`Минимальная сумма — ${money(LIMITS.minDeposit)}.`);
    render();
    return;
  }
  if (amount > LIMITS.maxDeposit) {
    setMessage(`За одну операцию можно внести не больше ${money(LIMITS.maxDeposit)}.`);
    render();
    return;
  }
  if (amount > remainingDeposit()) {
    setMessage(`Суточный лимит исчерпан. Можно внести ещё ${money(remainingDeposit())}.`);
    render();
    return;
  }

  state.balance += amount;
  state.depositedToday += amount;
  pushHistory({ type: "deposit", amount, balance: state.balance });
  saveState();
  ui.receipt = { title: "Наличные приняты", amount, plan: null, balance: state.balance };
  ui.step = "receipt";
  ui.buffer = "";
  ui.message = "";
  render();
}

function confirm() {
  if (ui.step === "pin") checkPin();
  else if (ui.step === "withdraw") withdraw();
  else if (ui.step === "deposit") deposit();
}

function pressDigit(digit) {
  const max = ui.step === "pin" ? 4 : 7;
  if (!["pin", "withdraw", "deposit"].includes(ui.step)) return;
  if (ui.buffer.length >= max) return;
  ui.buffer += digit;
  ui.message = "";
  render();
}

function clearBuffer() {
  if (!["pin", "withdraw", "deposit"].includes(ui.step)) return;
  ui.buffer = ui.buffer.slice(0, -1);
  ui.message = "";
  render();
}

function resetDemo() {
  localStorage.removeItem(STORAGE_KEY);
  state = defaultState();
  ui.step = "pin";
  ui.buffer = "";
  ui.receipt = null;
  ui.message = "";
  render();
}

function renderSide() {
  const rows = [
    ["Баланс", money(state.balance)],
    ["Снятие сегодня", `${money(state.withdrawnToday)} из ${money(LIMITS.dailyWithdraw)}`],
    ["Можно снять", money(remainingWithdraw())],
    ["Внесение сегодня", `${money(state.depositedToday)} из ${money(LIMITS.dailyDeposit)}`],
    ["Можно внести", money(remainingDeposit())],
    ["В кассете", money(atmCash())]
  ];
  limitsEl.innerHTML = rows.map(([label, value]) => `<li><span>${label}</span><b>${value}</b></li>`).join("");
  cassettesEl.innerHTML = DENOMINATIONS
    .map((note) => `<li><span>${money(note)}</span><b>${state.cassettes[note]} шт.</b></li>`)
    .join("");
  cardSlot.textContent = state.blocked ? "Карта заблокирована" : "Карта в слоте";
  cardSlot.classList.toggle("warn", state.blocked);
}

function messageHtml() {
  if (!ui.message) return "";
  return `<p class="alert${ui.messageOk ? " ok" : ""}">${ui.message}</p>`;
}

function historyHtml() {
  if (state.history.length === 0) return `<p class="empty">Операций пока нет.</p>`;
  return `<ul class="history">${state.history.map((item) => {
    const sign = item.type === "deposit" ? "+" : "−";
    const cls = item.type === "deposit" ? "plus" : "minus";
    const title = item.type === "deposit" ? "Внесение" : "Снятие";
    return `<li>
      <b>${title}</b>
      <b class="${cls}">${sign}${money(item.amount)}</b>
      <span class="meta">${formatWhen(item.at)}</span>
      <span class="meta">Остаток ${money(item.balance)}</span>
    </li>`;
  }).join("")}</ul>`;
}

function billsHtml(plan) {
  const items = DENOMINATIONS
    .filter((note) => plan[note])
    .map((note) => `<li>${plan[note]} × ${money(note)}</li>`)
    .join("");
  return `<ul class="bills">${items}</ul>`;
}

function renderScreen() {
  if (ui.step === "blocked") {
    screen.innerHTML = `
      <h2>Карта заблокирована</h2>
      <p>PIN введён неверно ${MAX_PIN_ATTEMPTS} раза. Чтобы продолжить демонстрацию, сбросьте симуляцию.</p>
      ${messageHtml()}`;
    return;
  }

  if (ui.step === "pin") {
    const dots = "●".repeat(ui.buffer.length) + "○".repeat(4 - ui.buffer.length);
    screen.innerHTML = `
      <h2>Введите PIN-код</h2>
      <p>Четыре цифры. После трёх ошибок карта блокируется.</p>
      <div class="dots" aria-label="Введено цифр: ${ui.buffer.length}">${dots}</div>
      ${messageHtml()}`;
    return;
  }

  if (ui.step === "menu") {
    screen.innerHTML = `
      <h2>Здравствуйте</h2>
      <p>Баланс ${money(state.balance)}. Снять сегодня можно ещё ${money(remainingWithdraw())}.</p>
      <div class="menu">
        <button type="button" data-go="withdraw"><strong>Снять наличные</strong><span>До ${money(LIMITS.maxWithdraw)} за раз, купюры от 200</span></button>
        <button type="button" data-go="deposit"><strong>Внести наличные</strong><span>До ${money(LIMITS.maxDeposit)} за раз, сумма кратна 100</span></button>
        <button type="button" data-go="history"><strong>История операций</strong><span>${state.history.length} записей</span></button>
        <button type="button" data-go="pin"><strong>Завершить обслуживание</strong><span>Вернуться к вводу PIN</span></button>
      </div>`;
    return;
  }

  if (ui.step === "withdraw" || ui.step === "deposit") {
    const isWithdraw = ui.step === "withdraw";
    const shown = ui.buffer ? money(Number(ui.buffer)) : "0 сом";
    const quick = (isWithdraw ? [1000, 2000, 5000, 10000] : [500, 1000, 5000, 10000])
      .map((value) => `<button type="button" data-amount="${value}">${new Intl.NumberFormat("ru-RU").format(value)}</button>`)
      .join("");
    screen.innerHTML = `
      <h2>${isWithdraw ? "Снятие наличных" : "Внесение наличных"}</h2>
      <p>${isWithdraw
        ? `Доступно ${money(Math.min(state.balance, remainingWithdraw(), atmCash()))}. Лимит операции ${money(LIMITS.maxWithdraw)}.`
        : `Можно внести ещё ${money(remainingDeposit())}. Сумма кратна 100.`}</p>
      <div class="amount-line">${shown}</div>
      <div class="quick">${quick}</div>
      ${messageHtml()}
      <button type="button" class="ghost" data-go="menu">Назад в меню</button>`;
    return;
  }

  if (ui.step === "history") {
    screen.innerHTML = `
      <h2>История операций</h2>
      ${historyHtml()}
      <button type="button" class="ghost" data-go="menu">Назад в меню</button>`;
    return;
  }

  if (ui.step === "receipt" && ui.receipt) {
    const sign = ui.receipt.plan ? "−" : "+";
    screen.innerHTML = `
      <h2>${ui.receipt.title}</h2>
      <div class="amount-line">${sign}${money(ui.receipt.amount)}</div>
      <p>Остаток на счёте: ${money(ui.receipt.balance)}</p>
      ${ui.receipt.plan ? billsHtml(ui.receipt.plan) : ""}
      <div class="menu">
        <button type="button" data-go="menu"><strong>В меню</strong><span>Новая операция</span></button>
        <button type="button" data-go="pin"><strong>Завершить</strong><span>Забрать карту</span></button>
      </div>`;
  }
}

function renderKeypad() {
  const active = ["pin", "withdraw", "deposit"].includes(ui.step) && !state.blocked;
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "OK"];
  keypad.innerHTML = keys.map((key) => {
    const cls = key === "C" ? "key-clear" : key === "OK" ? "key-ok" : "";
    return `<button type="button" class="${cls}" data-key="${key}" ${active ? "" : "disabled"}>${key}</button>`;
  }).join("");
}

function render() {
  renderScreen();
  renderKeypad();
  renderSide();
}

screen.addEventListener("click", (event) => {
  const goBtn = event.target.closest("[data-go]");
  if (goBtn) {
    go(goBtn.dataset.go);
    return;
  }
  const amountBtn = event.target.closest("[data-amount]");
  if (amountBtn && (ui.step === "withdraw" || ui.step === "deposit")) {
    ui.buffer = amountBtn.dataset.amount;
    ui.message = "";
    render();
  }
});

keypad.addEventListener("click", (event) => {
  const keyBtn = event.target.closest("[data-key]");
  if (!keyBtn || keyBtn.disabled) return;
  const key = keyBtn.dataset.key;
  if (key === "C") clearBuffer();
  else if (key === "OK") confirm();
  else pressDigit(key);
});

document.addEventListener("keydown", (event) => {
  if (event.key >= "0" && event.key <= "9") pressDigit(event.key);
  else if (event.key === "Backspace") {
    event.preventDefault();
    clearBuffer();
  } else if (event.key === "Enter") confirm();
  else if (event.key === "Escape" && ["withdraw", "deposit", "history", "receipt"].includes(ui.step)) go("menu");
});

document.getElementById("resetDemo").addEventListener("click", resetDemo);

render();
