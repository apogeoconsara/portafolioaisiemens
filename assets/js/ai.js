// Builds a compact, factual data context string from the current report —
// this is what grounds both the executive summary and the assistant.
function buildDataContext(report, rowCount) {
  const { kpis, charts } = report;
  const lines = [];
  lines.push(`Dataset: ${rowCount} SAP FI/CO actual/plan line items (BUKRS/KOKRS/GJAHR/POPER/KOSTL/KSTAR schema) joined against cost-center master data (CSKS/CSKT-style), an MM inventory extract, and a non-SAP ops KPI feed. ${kpis.costCenterCount} cost centers (KOSTL), latest period ${kpis.latestMonth}.`);
  lines.push(`All months combined, USD: $${Math.round(kpis.totalActual)} vs. plan $${Math.round(kpis.totalBudget)}.`);
  lines.push(`Budget variance in ${kpis.latestMonth}: ${kpis.latestVariancePct.toFixed(1)}%.`);
  lines.push(`Average productivity index: ${kpis.avgProductivity.toFixed(2)} (target 1.00).`);
  lines.push(`Average inventory gap vs. reorder point (MINBE): ${kpis.inventoryGapPct.toFixed(1)}%.`);
  const latest = charts.budgetByMonth.at(-1);
  const gap = latest.actual - latest.budget;
  lines.push(`Latest month USD: actual ${latest.actual}, budget ${latest.budget}, variance ${gap}.`);
  for (const row of report.closeRows) {
    const share = gap ? Math.round(100 * row.gap / gap) : 0;
    lines.push(`${row.kostl} ${row.area} (${row.kostl_name}): USD posted ${row.actual_usd}, plan ${row.budget_usd}, variance ${row.gap}, contribution ${share}% of net monthly variance.`);
  }
  lines.push("Variance by cost center (latest period):");
  charts.varianceByCC.forEach(v => lines.push(`- ${v.ccLabel}: ${v.variance.toFixed(1)}% vs. plan${v.unmastered ? " [GOVERNANCE ISSUE: this KOSTL has no cost-center master record]" : ""}${v.blocked ? " [GOVERNANCE ISSUE: this KOSTL is BLOCKED in master data]" : ""}`));
  if (charts.inventoryByCC.length) {
    lines.push("Inventory actual (LABST) vs. reorder point (MINBE), latest period:");
    charts.inventoryByCC.forEach(i => lines.push(`- ${i.ccLabel}: ${i.actual} actual vs. ${i.target} reorder point`));
  }
  lines.push("Productivity index by period: " + charts.productivityByMonth.map(p => `${p.month}=${p.index.toFixed(2)}`).join(", "));
  lines.push("Control findings: " + report.insights.map(i => t(i.key, i.vars)).join(" "));
  return lines.join("\n");
}

async function requestFinance(task, context, lang, question = "") {
  const response = await fetch("/api/finance", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ task, context, lang, question }),
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(String(response.status));
  const { text } = await response.json();
  if (!text) throw new Error("empty");
  return text.replace(/\*\*/g, "").replace(/^#{1,4}\s+/gm, "");
}

function generateExecutiveSummary(context, lang) {
  return requestFinance("summary", context, lang);
}

function chatWithAssistant(question, context, lang, history) {
  const recent = history.slice(-4).map(m => m.role + " " + m.content).join("\n").slice(-1500);
  return requestFinance("chat", context + "\nRecent conversation\n" + recent, lang, question);
}
