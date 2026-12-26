const FILTER_IDS = ["year", "region", "state", "category", "segment", "ship_mode"];
const COLORS = ["#3b82f6", "#f59e0b", "#a855f7", "#22d3ee", "#f472b6"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const CONFIG = { responsive: true, displayModeBar: false };
const el = (id) => document.getElementById(id);
let latestRequest = 0;

function showMessage(text) {
  el("message").textContent = text;
  el("message").hidden = !text;
}

async function getJSON(url) {
  const response = await fetch(url);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Server error");
  return data;
}

function layout(extra = {}) {
  return {
    paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)",
    font: { color: "#fff", size: 12 }, margin: { l: 55, r: 15, t: 10, b: 40 },
    colorway: COLORS, ...extra,
  };
}

function draw(id, traces, extra) {
  Plotly.react(id, traces, layout(extra), CONFIG);
}

function empty(id) {
  draw(id, [], {
    xaxis: { visible: false }, yaxis: { visible: false },
    annotations: [{ text: "No data available", showarrow: false }],
  });
}

function donut(id, data) {
  if (!data || !data.values.length) return empty(id);
  draw(id, [{
    type: "pie", hole: 0.6, labels: data.labels, values: data.values,
    textinfo: "percent", marker: { colors: COLORS },
    hovertemplate: "%{label}<br>$%{value:,.0f}<extra></extra>",
  }], { margin: { l: 10, r: 10, t: 10, b: 30 }, legend: { orientation: "h", x: 0, y: -0.05 } });
}

function bars(id, data, color) {
  if (!data || !data.values.length) return empty(id);
  const short = (s) => (s.length > 28 ? s.slice(0, 27) + "…" : s);
  // reversed so the largest bar is at the top
  const names = [...data.labels].reverse();
  const values = [...data.values].reverse();
  draw(id, [{
    type: "bar", orientation: "h", x: values, y: names, customdata: names,
    marker: { color }, hovertemplate: "%{customdata}<br>$%{x:,.0f}<extra></extra>",
  }], {
    xaxis: { gridcolor: "#2c45a8", tickprefix: "$" },
    yaxis: { automargin: true, tickmode: "array", tickvals: names, ticktext: names.map(short) },
  });
}

function salesLines(rows) {
  if (!rows || !rows.length) return empty("salesChart");
  const years = [...new Set(rows.map((r) => r.year))];
  const traces = years.map((year) => {
    const items = rows.filter((r) => r.year === year);
    return {
      type: "scatter", mode: "lines+markers", name: String(year),
      x: items.map((r) => MONTHS[r.month - 1]), y: items.map((r) => r.value),
    };
  });
  draw("salesChart", traces, {
    xaxis: { categoryorder: "array", categoryarray: MONTHS, gridcolor: "#2c45a8" },
    yaxis: { gridcolor: "#2c45a8", tickprefix: "$" },
    legend: { orientation: "h", y: 1.12 }, margin: { l: 55, r: 15, t: 30, b: 40 },
  });
}

function profitArea(rows) {
  if (!rows || !rows.length) return empty("profitChart");
  draw("profitChart", [{
    type: "scatter", mode: "lines", fill: "tozeroy",
    x: rows.map((r) => `${r.year}-${String(r.month).padStart(2, "0")}-01`),
    y: rows.map((r) => r.value), line: { color: "#a855f7" },
    hovertemplate: "%{x|%b %Y}<br>$%{y:,.0f}<extra></extra>",
  }], {
    xaxis: { type: "date", gridcolor: "#2c45a8" },
    yaxis: { gridcolor: "#2c45a8", tickprefix: "$" },
  });
}

function stateMap(data) {
  if (!data) return empty("mapChart");
  draw("mapChart", [{
    type: "choropleth", locationmode: "USA-states", locations: data.codes, z: data.values,
    text: data.names, colorscale: [[0, "#bfdbfe"], [0.5, "#3b82f6"], [1, "#7c3aed"]],
    hovertemplate: "%{text}<br>$%{z:,.0f}<extra></extra>",
    colorbar: { thickness: 10 },
  }], {
    margin: { l: 0, r: 0, t: 0, b: 0 },
    geo: { scope: "usa", bgcolor: "rgba(0,0,0,0)", showlakes: false, landcolor: "#1d2f6f" },
  });
}

function updateKPIs(k) {
  const money = ["sales", "profit"];
  Object.entries(k).forEach(([key, value]) => {
    el("card-" + key).hidden = value === null;
    if (value === null) return;
    el(key).textContent = money.includes(key)
      ? value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })
      : value.toLocaleString("en-US");
  });
}

async function refresh() {
  const params = new URLSearchParams();
  FILTER_IDS.forEach((id) => { if (el(id).value) params.set(id, el(id).value); });
  document.querySelectorAll("#regionButtons button").forEach((b) =>
    b.classList.toggle("active", b.dataset.region === el("region").value));

  const requestNumber = ++latestRequest;
  try {
    const data = await getJSON("/api/data?" + params);
    if (requestNumber !== latestRequest) return; // ignore outdated replies
    showMessage(data.rows ? "" : "No records match these filters.");
    updateKPIs(data.kpis);
    donut("segmentChart", data.segment);
    el("paymentTitle").textContent = data.payment ? "Sales by Payment Mode" : "Sales by Region";
    donut("paymentChart", data.payment || data.region);
    bars("categoryChart", data.category, "#3b82f6");
    bars("shipChart", data.ship, "#f59e0b");
    bars("productChart", data.products, "#a855f7");
    salesLines(data.sales_month);
    profitArea(data.profit_month);
    stateMap(data.states);
  } catch (error) {
    showMessage("Error: " + error.message);
  }
}

async function init() {
  if (!window.Plotly) return showMessage("Plotly did not load. Check your internet connection.");
  try {
    const options = await getJSON("/api/filters");
    FILTER_IDS.forEach((id) => {
      const select = el(id);
      select.add(new Option("All", ""));
      (options[id] || []).forEach((v) => select.add(new Option(v, v)));
      select.parentElement.hidden = !options[id];
      select.addEventListener("change", refresh);
    });
    el("regionButtons").hidden = !options.region;
    document.querySelectorAll("#regionButtons button").forEach((button) =>
      button.addEventListener("click", () => {
        el("region").value = button.dataset.region;
        el("state").value = "";
        refresh();
      }));
    el("reset").addEventListener("click", () => {
      FILTER_IDS.forEach((id) => { el(id).value = ""; });
      refresh();
    });
    await refresh();
  } catch (error) {
    showMessage("Error: " + error.message);
  }
}

init();