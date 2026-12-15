// ---------- Global state ----------
let currentActualsHeaders = [];
let currentActuals = [];
let currentMaster = [];
let currentInventoryRaw = [];
let currentOps = [];
let currentFinance = [];
let currentInventory = [];
let currentSource = "";
let currentReport = null;
let activeView = "overview";
let chatHistory = [];

// ---------- i18n application ----------
function applyI18n() {
  document.documentElement.lang = CURRENT_LANG;
  document.querySelectorAll("[data-i18n]").forEach(el => {
    el.textContent = t(el.getAttribute("data-i18n"));
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach(el => {
    el.placeholder = t(el.getAttribute("data-i18n-placeholder"));
  });
  document.getElementById("chatInput").placeholder = t("assistant.placeholder");
  renderTopbar();
}

function renderTopbar() {
  document.getElementById("viewTitle").textContent = t(`${activeView}.title`);
  document.getElementById("viewDesc").textContent = t(`${activeView}.desc`);
}

// ---------- View switching ----------
function switchView(view) {
  document.getElementById("toolsMenu").open = false;
  activeView = view;
  document.querySelector(".main").scrollTop = 0;
  document.querySelectorAll(".nav-item").forEach(b => b.classList.toggle("active", b.dataset.view === view));
  document.querySelectorAll(".view").forEach(s => s.classList.toggle("active", s.dataset.group === view));
  renderTopbar();
}

document.querySelector(".topnav").addEventListener("click", (e) => {
  const btn = e.target.closest(".nav-item");
  if (btn) switchView(btn.dataset.view);
});

// ---------- Language toggle ----------
document.getElementById("langToggle").addEventListener("click", (e) => {
  const btn = e.target.closest(".lang-btn");
  if (!btn) return;
  setLang(btn.dataset.lang);
  document.querySelectorAll(".lang-btn").forEach(b => b.classList.toggle("active", b.dataset.lang === CURRENT_LANG));
  applyI18n();
  renderChatSuggestions();
  if (document.getElementById("chatLog").children.length <= 1) {
    document.getElementById("chatLog").innerHTML = "";
    appendMessage(t("assistant.greeting"), "bot");
  }
  if (currentReport) {
    renderDashboard(currentReport);
    renderQualityChecks(lastQualityChecks || []);
    renderRuleBasedInsights(currentReport);
  }
  renderGovernance();
});

// ---------- Pipeline: quality checks ----------
let lastQualityChecks = [];
function renderQualityChecks(checks) {
  const list = document.getElementById("qualityList");
  list.innerHTML = checks.map(c => `
    <li class="${c.passed ? "pass" : "fail"}">
      <span class="check-icon">${c.passed ? "✓" : "✕"}</span>
      <div>
        <span>${t(c.key, c.vars)}</span>
        ${!c.passed && c.detail && c.detail.length ? `<div class="check-detail">${c.detail.join(", ")}</div>` : ""}
      </div>
    </li>
  `).join("");
}

// ---------- Pipeline: automation log ----------
function renderLogLine(text) {
  const log = document.getElementById("automationLog");
  if (log.querySelector(".muted")) log.innerHTML = "";
  const line = document.createElement("div");
  line.className = "log-line";
  const time = new Date().toLocaleTimeString();
  line.innerHTML = `<span class="log-time">${time}</span><span>${text}</span>`;
  log.appendChild(line);
  log.scrollTop = log.scrollHeight;
}

function setStepState(step, state) {
  const el = document.querySelector(`.step[data-step="${step}"]`);
  if (!el) return;
  el.classList.remove("active", "done");
  if (state) el.classList.add(state);
}

function resetSteps() {
  document.querySelectorAll(".step").forEach(el => el.classList.remove("active", "done"));
}

async function runPipelineAnimation(animated) {
  const delay = animated ? 450 : 0;
  const wait = (ms) => new Promise(r => setTimeout(r, ms));
  const t0 = performance.now();

  resetSteps();
  setStepState("extract", "active");
  if (animated) await wait(delay);
  renderLogLine(t("pipeline.log.extract", { rows: currentActuals.length, source: currentSource }));
  setStepState("extract", "done");

  setStepState("validate", "active");
  if (animated) await wait(delay);
  const { finance, inventory } = buildEnrichedDataset(currentActuals, currentMaster, currentInventoryRaw, currentOps);
  currentFinance = finance;
  currentInventory = inventory;
  const checks = runQualityChecks(currentActualsHeaders, currentActuals, finance);
  lastQualityChecks = checks;
  renderQualityChecks(checks);
  const failed = checks.filter(c => !c.passed).length;
  renderLogLine(failed === 0
    ? t("pipeline.log.validate.ok", { n: REQUIRED_ACTUALS_COLUMNS.length })
    : t("pipeline.log.validate.fail", { n: failed }));
  setStepState("validate", "done");

  setStepState("transform", "active");
  if (animated) await wait(delay);
  const report = computeReport(finance, inventory);
  report.closeRows = finance.filter(row => row.month === report.kpis.latestMonth)
    .map(row => ({...row, gap: row.actual_usd - row.budget_usd}))
    .sort((a, b) => b.gap - a.gap);
  currentReport = report;
  renderLogLine(t("pipeline.log.transform", { cc: report.kpis.costCenterCount }));
  setStepState("transform", "done");

  setStepState("load", "active");
  if (animated) await wait(delay);
  loadAllTables({ actuals: currentActuals, master: currentMaster, inventory: currentInventoryRaw, ops: currentOps, finance: currentFinance });
  renderDashboard(report);
  renderRuleBasedInsights(report);
  document.getElementById("sqlInput").value = SQL_DEFAULT_QUERY;
  runSqlQuery();
  renderLogLine(t("pipeline.log.load"));
  renderGovernance();
  setStepState("load", "done");

  const ms = Math.round(performance.now() - t0);
  renderLogLine(t("pipeline.log.done", { ms: animated ? ms : "<1" }));

  document.getElementById("pipelineStatus").textContent = t("pipeline.status.loaded", { rows: currentActuals.length, source: currentSource });
}

function loadDataset({ actualsText, masterText, inventoryText, opsText }, source, animated) {
  const actualsParsed = parseCSV(actualsText);
  currentActualsHeaders = actualsParsed.headers;
  currentActuals = actualsParsed.rows;
  currentMaster = parseCSV(masterText).rows;
  currentInventoryRaw = parseCSV(inventoryText).rows;
  currentOps = parseCSV(opsText).rows;
  currentSource = source;
  runPipelineAnimation(animated);
}

function fetchText(path) { return fetch(path).then(r => r.text()); }

document.getElementById("loadSampleBtn").addEventListener("click", () => {
  Promise.all([
    fetchText("assets/data/fico_actuals.csv"),
    fetchText("assets/data/cost_center_master.csv"),
    fetchText("assets/data/inventory_mm.csv"),
    fetchText("assets/data/ops_kpis.csv")
  ]).then(([actualsText, masterText, inventoryText, opsText]) => {
    loadDataset({ actualsText, masterText, inventoryText, opsText }, "fico_actuals.csv", true);
  });
});

document.getElementById("runPipelineBtn").addEventListener("click", () => {
  if (!currentActuals.length) return;
  runPipelineAnimation(true);
});

// ---------- Dashboard ----------
function deltaClass(pct) {
  if (Math.abs(pct) <= 3) return "good";
  if (Math.abs(pct) <= 8) return "warn";
  return "bad";
}

function renderKPIs(report) {
  const { kpis } = report;
  const row = document.getElementById("kpiRow");
  const cards = [
    { label: t("dashboard.kpi.spend"), value: fmtUSD(kpis.totalActual), delta: t("dashboard.kpi.spend.sub", { budget: fmtUSD(kpis.totalBudget) }), cls: "good" },
    { label: t("dashboard.kpi.variance", { month: kpis.latestMonth }), value: `${kpis.latestVariancePct.toFixed(1)}%`, delta: kpis.latestVariancePct > 0 ? t("dashboard.kpi.variance.over") : t("dashboard.kpi.variance.under"), cls: deltaClass(kpis.latestVariancePct) },
    { label: t("dashboard.kpi.productivity"), value: kpis.avgProductivity.toFixed(2), delta: kpis.avgProductivity >= 1 ? t("dashboard.kpi.productivity.over") : t("dashboard.kpi.productivity.under"), cls: kpis.avgProductivity >= 1 ? "good" : "warn" },
    { label: t("dashboard.kpi.inventory"), value: `${kpis.inventoryGapPct.toFixed(1)}%`, delta: kpis.inventoryGapPct > 0 ? t("dashboard.kpi.inventory.over") : t("dashboard.kpi.inventory.under"), cls: deltaClass(kpis.inventoryGapPct) }
  ];
  row.innerHTML = cards.map(c => `
    <div class="kpi-card">
      <div class="kpi-label">${c.label}</div>
      <div class="kpi-value">${c.value}</div>
      <div class="kpi-delta ${c.cls}">${c.delta}</div>
    </div>
  `).join("");
}

let chartRefs = {};
function destroyCharts() { Object.values(chartRefs).forEach(c => c && c.destroy()); chartRefs = {}; }

const CHART_COLORS = { accent: "#0077b6", accent2: "#0091d4", good: "#1a9c63", warn: "#b5720a", bad: "#d1373f", grid: "#e3e8f1", text: "#5a6478" };

function baseOptions(extra = {}) {
  return Object.assign({
    responsive: true,
    maintainAspectRatio: false,
    plugins: { legend: { labels: { color: CHART_COLORS.text, boxWidth: 12, font: { size: 11 } } } },
    scales: {
      x: { ticks: { color: CHART_COLORS.text, font: { size: 10 } }, grid: { color: CHART_COLORS.grid } },
      y: { ticks: { color: CHART_COLORS.text, font: { size: 10 } }, grid: { color: CHART_COLORS.grid } }
    }
  }, extra);
}

function renderCharts(report) {
  destroyCharts();
  const { budgetByMonth, varianceByCC, inventoryByCC, productivityByMonth } = report.charts;

  chartRefs.budget = new Chart(document.getElementById("chartBudget"), {
    type: "line",
    data: {
      labels: budgetByMonth.map(b => b.month),
      datasets: [
        { label: t("dashboard.legend.actual"), data: budgetByMonth.map(b => b.actual), borderColor: CHART_COLORS.accent, backgroundColor: "transparent", tension: 0.3 },
        { label: t("dashboard.legend.budget"), data: budgetByMonth.map(b => b.budget), borderColor: CHART_COLORS.text, backgroundColor: "transparent", borderDash: [6, 4], tension: 0.3 }
      ]
    },
    options: baseOptions()
  });

  chartRefs.variance = new Chart(document.getElementById("chartVariance"), {
    type: "bar",
    data: {
      labels: varianceByCC.map(v => v.ccLabel),
      datasets: [{ data: varianceByCC.map(v => v.variance), backgroundColor: varianceByCC.map(v => v.variance > 5 ? CHART_COLORS.bad : v.variance < -5 ? CHART_COLORS.good : CHART_COLORS.accent2) }]
    },
    options: baseOptions({ plugins: { legend: { display: false } } })
  });

  chartRefs.inventory = new Chart(document.getElementById("chartInventory"), {
    type: "bar",
    data: {
      labels: inventoryByCC.map(i => i.ccLabel),
      datasets: [
        { label: t("dashboard.legend.actual"), data: inventoryByCC.map(i => i.actual), backgroundColor: CHART_COLORS.accent },
        { label: t("dashboard.legend.target"), data: inventoryByCC.map(i => i.target), backgroundColor: CHART_COLORS.text }
      ]
    },
    options: baseOptions()
  });

  chartRefs.productivity = new Chart(document.getElementById("chartProductivity"), {
    type: "line",
    data: {
      labels: productivityByMonth.map(p => p.month),
      datasets: [{ data: productivityByMonth.map(p => p.index), borderColor: CHART_COLORS.good, backgroundColor: "rgba(26,156,99,0.12)", fill: true, tension: 0.3 }]
    },
    options: baseOptions({ plugins: { legend: { display: false } } })
  });
}

function renderDashboard(report) {
  renderKPIs(report);
  renderCharts(report);
}

// ---------- SQL Explorer ----------
document.getElementById("sqlInput").value = SQL_DEFAULT_QUERY;

function runSqlQuery() {
  const query = document.getElementById("sqlInput").value.trim();
  const status = document.getElementById("sqlStatus");
  const table = document.getElementById("sqlResult");
  if (!query || !currentActuals.length) return;
  try {
    const { columns, rows } = runSql(query);
    status.textContent = t("sql.rows", { n: rows.length });
    status.classList.remove("bad");
    table.innerHTML = `
      <thead><tr>${columns.map(c => `<th>${c}</th>`).join("")}</tr></thead>
      <tbody>${rows.map(r => `<tr>${columns.map(c => `<td>${r[c]}</td>`).join("")}</tr>`).join("")}</tbody>
    `;
  } catch (err) {
    status.textContent = t("sql.error", { msg: err.message });
    status.classList.add("bad");
    table.innerHTML = "";
  }
}

document.getElementById("runSqlBtn").addEventListener("click", runSqlQuery);
document.querySelectorAll(".chip[data-sql]").forEach(btn => {
  btn.addEventListener("click", () => {
    document.getElementById("sqlInput").value = SQL_EXAMPLES[btn.dataset.sql];
    runSqlQuery();
  });
});

// ---------- Month-end review ----------
const toolsMenu = document.getElementById("toolsMenu");
document.addEventListener("click", event => {
  if (!toolsMenu.contains(event.target)) toolsMenu.open = false;
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape") toolsMenu.open = false;
});
document.getElementById("seeTrends").addEventListener("click", () => switchView("dashboard"));

function renderCloseCase(report) {
  const rows = report.closeRows;
  const latest = report.charts.budgetByMonth.at(-1);
  const variance = latest.actual - latest.budget;
  document.getElementById("overage").textContent = fmtUSD(variance) + "  ·  " + report.kpis.latestVariancePct.toFixed(1) + "%";
  document.getElementById("spent").textContent = fmtUSD(latest.actual);
  document.getElementById("planned").textContent = fmtUSD(latest.budget);
  const labels = CURRENT_LANG === "es"
    ? {MFG:"Manufactura", SCM:"Suministro", ITD:"Tecnología", FICO:"Finanzas"}
    : {MFG:"Manufacturing", SCM:"Supply Chain", ITD:"IT", FICO:"Finance"};
  const largest = rows[0];
  document.getElementById("driver").textContent = t("brief.driverText", {
    area: labels[largest.kostl_group] || largest.area,
    share: Math.round(100 * largest.gap / variance)
  });
  const areas = document.getElementById("areas");
  areas.replaceChildren();
  for (const row of rows) {
    const line = document.createElement("div");
    line.className = "area-row";
    const name = document.createElement("span");
    name.textContent = labels[row.kostl_group] || row.area;
    const bar = document.createElement("span");
    bar.className = "bar";
    bar.style.setProperty("--size", Math.abs(row.gap / largest.gap) * 100 + "%");
    const amount = document.createElement("b");
    amount.textContent = fmtUSD(row.gap);
    line.append(name, bar, amount);
    areas.append(line);
  }
  const entry = rows.find(row => row.blocked);
  document.getElementById("closeCase").hidden = !entry;
  if (!entry) return;
  document.getElementById("closeAmount").textContent = fmtUSD(entry.actual_usd);
  document.getElementById("closeDetail").textContent = entry.kostl_name + " · " + entry.kostl;
  document.getElementById("closeGap").textContent = t("brief.gap", {plan: fmtUSD(entry.budget_usd), gap: fmtUSD(entry.gap)});
}

document.getElementById("caseSql").addEventListener("click", () => {
  const [year, period] = currentReport.kpis.latestMonth.split("-").map(Number);
  document.getElementById("sqlInput").value = `SELECT a.kostl, m.kostl_name, m.status, a.gjahr, a.poper, a.actual_amount, a.waers
FROM fico_actuals a
JOIN cost_center_master m ON a.kokrs = m.kokrs AND a.kostl = m.kostl AND a.bukrs = m.bukrs
WHERE m.status = 'BLOCKED' AND a.gjahr = ${year} AND a.poper = ${period};`;
  switchView("sql");
  runSqlQuery();
});

for (const id of ["caseNote", "sqlNote"]) {
  document.getElementById(id).addEventListener("click", () => switchView("ai"));
}

// ---------- Insights ----------
function renderRuleBasedInsights(report) {
  const body = document.getElementById("insightsBody");
  const note = document.getElementById("insightsNote");
  renderCloseCase(report);
  note.textContent = "";
  const labelKey = { risk: "insights.risk", watch: "insights.watch", ok: "insights.ok" };
  body.innerHTML = `
    <h3 class="insights-heading">${t("insights.rule.title")}</h3>
    <ul class="insights-list">
      ${report.insights.filter(i => i.level === "risk").map(i => `<li><span class="badge ${i.level}">${t(labelKey[i.level])}:</span> ${t(i.key, i.vars)}</li>`).join("")}
    </ul>
  `;
}

document.getElementById("generateInsightsBtn").addEventListener("click", async () => {
  if (!currentReport) return;
  const note = document.getElementById("insightsNote");
  const body = document.getElementById("insightsBody");

  const button = document.getElementById("generateInsightsBtn");
  button.disabled = true;
  const lang = CURRENT_LANG;
  const report = currentReport;
  note.textContent = t("insights.generating");
  try {
    const ctx = buildDataContext(currentReport, currentActuals.length);
    const summary = await generateExecutiveSummary(ctx, CURRENT_LANG);
    if (lang !== CURRENT_LANG || report !== currentReport) return;
    note.textContent = "";
    const heading = document.createElement("h3");
    heading.className = "insights-heading";
    heading.textContent = t("insights.ai.title");
    const list = document.createElement("ul");
    list.className = "insights-list ai";
    for (const line of summary.split("\n").filter(l => l.trim())) {
      const item = document.createElement("li");
      item.textContent = line.replace(/^[-•]\s*/, "");
      list.appendChild(item);
    }
    body.replaceChildren(heading, list);
  } catch {
    renderRuleBasedInsights(currentReport);
    note.textContent = t("insights.error");
  } finally {
    button.disabled = false;
  }
});

// ---------- Assistant ----------
function appendMessage(text, who) {
  const log = document.getElementById("chatLog");
  const div = document.createElement("div");
  div.className = `msg ${who}`;
  div.textContent = text;
  log.appendChild(div);
  log.scrollTop = log.scrollHeight;
  return div;
}

function renderChatSuggestions() {
  const box = document.getElementById("chatSuggestions");
  const prompts = CURRENT_LANG === "es"
    ? ["¿Los $70,800 son sobrecosto?", "¿Qué explica el exceso de junio?", "¿Qué debo validar antes de cerrar?"]
    : ["Is $70,800 the overrun?", "What drove June's overspend?", "What should I verify before closing?"];
  box.innerHTML = prompts.map(p => `<button type="button" class="chip">${p}</button>`).join("");
  box.querySelectorAll(".chip").forEach(btn => {
    btn.addEventListener("click", () => {
      document.getElementById("chatInput").value = btn.textContent;
      document.getElementById("chatForm").requestSubmit();
    });
  });
}

document.getElementById("chatForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = document.getElementById("chatInput");
  const text = input.value.trim();
  if (!text || !currentReport || input.disabled) return;
  input.disabled = true;
  appendMessage(text, "user");
  input.value = "";

  const thinkingEl = appendMessage(t("assistant.thinking"), "bot");

  try {
    const ctx = buildDataContext(currentReport, currentActuals.length);
    const answer = await chatWithAssistant(text, ctx, CURRENT_LANG, chatHistory);
    thinkingEl.textContent = "Claude · " + answer;
    chatHistory.push({ role: "user", content: text }, { role: "assistant", content: answer });
    if (chatHistory.length > 12) chatHistory = chatHistory.slice(-12);
  } catch (err) {
    const label = err.message === "422"
      ? (CURRENT_LANG === "es" ? "Verificación local" : "Local check")
      : t("assistant.error");
    thinkingEl.textContent = `${label}\n\n${answerFallback(text, currentReport, CURRENT_LANG)}`;
  } finally {
    input.disabled = false;
    const log = document.getElementById("chatLog");
    log.scrollTop = log.scrollHeight;
  }
});

// ---------- Init ----------
applyI18n();
renderGovernance();
renderChatSuggestions();
appendMessage(t("assistant.greeting"), "bot");

Promise.all([
  fetchText("assets/data/fico_actuals.csv"),
  fetchText("assets/data/cost_center_master.csv"),
  fetchText("assets/data/inventory_mm.csv"),
  fetchText("assets/data/ops_kpis.csv")
]).then(([actualsText, masterText, inventoryText, opsText]) => {
  loadDataset({ actualsText, masterText, inventoryText, opsText }, "fico_actuals.csv", false);
});
