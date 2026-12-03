import { MODE, PAYMENT, STATUS, WEEKDAYS } from "../exports/excel.js";
import { C, chip, contentWidth, drawHead, ensureSpace, eyebrow, formatDate, formatShortDateTime, newDocument, panel, pdfBuffer } from "./kit.js";

// Sales and orders as a PDF: the period and filters, the headline numbers in
// panels, sales day by day, when customers order, the branches, the dishes
// and categories, cancellations, and the orders themselves. Quiet: one
// accent, thin rules, rounded panels, numbers right-aligned.

const STATUS_TONE = {
  placed: [C.warning, C.warningSoft],
  accepted: [C.brandStrong, C.brandSoft],
  preparing: [C.brandStrong, C.brandSoft],
  ready: [C.success, C.successSoft],
  on_the_way: [C.brandStrong, C.brandSoft],
  completed: [C.ink2, C.subtle],
  cancelled: [C.danger, C.dangerSoft],
};

const rwf = (v) => `RWF ${Math.round(v).toLocaleString("en-US")}`;
/** 12500 → "12.5k", 2400000 → "2.4M": for chart axes. */
const short = (v) => (v >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${+(v / 1e3).toFixed(1)}k` : String(Math.round(v)));

/** A round axis maximum at or above the data's, so the middle tick is a whole number. */
function niceMax(max) {
  if (max <= 4) return 4;
  const step = 10 ** Math.floor(Math.log10(max));
  return ([1, 2, 4, 6, 8, 10].find((m) => m * step >= max) ?? 10) * step;
}

/** "8 min", "1 h 5 min" or "–" */
function mins(value) {
  if (value === null || value === undefined) return "–";
  if (value < 60) return `${value} min`;
  return `${Math.floor(value / 60)} h${value % 60 ? ` ${value % 60} min` : ""}`;
}

/** Text on exactly one line in a box: anything longer ends in "…". */
function oneLine(doc, text, x, y, { width, size, align = "left", font = "regular", color = C.ink, spacing = 0 }) {
  doc.font(font).fontSize(size).fillColor(color).text(String(text), x, y, { width, align, height: size * 1.25, ellipsis: true, lineBreak: false, characterSpacing: spacing });
}

function sectionTitle(doc, label, title, hint) {
  ensureSpace(doc, 90);
  doc.moveDown(0.6);
  eyebrow(doc, label);
  doc.font("semibold").fontSize(15).fillColor(C.ink).text(title);
  if (hint) doc.font("regular").fontSize(9).fillColor(C.muted).text(hint, { width: contentWidth(doc) });
  doc.moveDown(0.8);
}

/** The headline numbers: a grid of panels, label above value above note. */
function kpiGrid(doc, items) {
  const left = doc.page.margins.left;
  const width = contentWidth(doc);
  const cols = 4;
  const gap = 10;
  const w = (width - gap * (cols - 1)) / cols;
  const h = 70;
  ensureSpace(doc, Math.ceil(items.length / cols) * (h + gap));
  const top = doc.y;
  items.forEach((item, i) => {
    const x = left + (i % cols) * (w + gap);
    const y = top + Math.floor(i / cols) * (h + gap);
    const lead = i === 0;
    panel(doc, { x, y, width: w, height: h, fill: lead ? C.ink : C.subtle, stroke: lead ? C.ink : C.subtle });
    oneLine(doc, item.label, x + 12, y + 10, { width: w - 24, size: 8, font: "medium", color: lead ? "#cfcdc7" : C.muted });
    // the largest size at which the value fits on its line
    doc.font("semibold");
    const size = [20, 17, 14, 12].find((sz) => doc.fontSize(sz).widthOfString(item.value) <= w - 24) ?? 11;
    oneLine(doc, item.value, x + 12, y + 24 + (20 - size) / 2, { width: w - 24, size, font: "semibold", color: lead ? "#ffffff" : C.ink });
    oneLine(doc, item.note, x + 12, y + 51, { width: w - 24, size: 7.5, color: lead ? "#cfcdc7" : C.muted });
  });
  doc.x = left;
  doc.y = top + Math.ceil(items.length / cols) * (h + gap) + 4;
}

/** Sales per day as columns. Says so in words when there were none. */
function dailyChart(doc, byDay) {
  const left = doc.page.margins.left;
  const width = contentWidth(doc);
  const height = 150;
  ensureSpace(doc, height + 30);
  const top = doc.y;
  panel(doc, { x: left, y: top, width, height: height + 10 });
  if (byDay.every((d) => d.sales === 0)) {
    doc.font("regular").fontSize(10).fillColor(C.muted).text(byDay.some((d) => d.orders) ? "No order was completed in this period." : "No orders were placed in this period.", left, top + height / 2, { width, align: "center" });
    doc.x = left;
    doc.y = top + height + 30;
    return;
  }
  const max = niceMax(Math.max(1, ...byDay.map((d) => d.sales)));
  const plotLeft = left + 40;
  const plotWidth = width - 56;
  const plotTop = top + 16;
  const plotHeight = height - 30;
  const step = plotWidth / byDay.length;
  const barW = Math.max(1.5, Math.min(18, step * 0.62));
  [0, 0.5, 1].forEach((t) => {
    const y = plotTop + plotHeight - plotHeight * t;
    doc.moveTo(plotLeft, y).lineTo(plotLeft + plotWidth, y).lineWidth(0.4).strokeColor(C.line).stroke();
    doc.font("regular").fontSize(7).fillColor(C.muted).text(short(max * t), left + 4, y - 3.5, { width: 32, align: "right", lineBreak: false });
  });
  byDay.forEach((d, i) => {
    const cx = plotLeft + step * i + step / 2;
    const h = (d.sales / max) * plotHeight;
    if (h > 0) doc.save().roundedRect(cx - barW / 2, plotTop + plotHeight - h, barW, h, Math.min(3, barW / 2)).fill(C.brand).restore();
  });
  const labels = byDay.length <= 8 ? byDay.map((_, i) => i) : [0, Math.floor(byDay.length / 2), byDay.length - 1];
  labels.forEach((i) => {
    const cx = plotLeft + step * i + step / 2;
    const label = new Date(`${byDay[i].day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
    doc.font("regular").fontSize(7).fillColor(C.muted).text(label, cx - 30, plotTop + plotHeight + 6, { width: 60, align: "center", lineBreak: false });
  });
  doc.x = left;
  doc.y = top + height + 30;
}

/** Weekday × hour of the day: the darker the cell, the more orders. */
function weekHourGrid(doc, grid) {
  const left = doc.page.margins.left;
  const width = contentWidth(doc);
  const labelW = 62;
  const cell = (width - labelW - 8) / 24;
  const h = 15;
  ensureSpace(doc, 7 * h + 40);
  const top = doc.y;
  const max = Math.max(0, ...grid.flat());
  if (max === 0) {
    doc.font("regular").fontSize(10).fillColor(C.muted).text("No orders to place in the week.", left, top + 10);
    doc.moveDown(1.5);
    return;
  }
  grid.forEach((hours, d) => {
    const y = top + d * (h + 2);
    oneLine(doc, WEEKDAYS[d], left, y + 3.5, { width: labelW - 6, size: 8, font: "medium", color: C.ink2 });
    hours.forEach((v, hr) => {
      const x = left + labelW + hr * cell;
      if (v === 0) doc.save().roundedRect(x + 0.5, y, cell - 1, h, 2.5).fill(C.subtle).restore();
      else doc.save().roundedRect(x + 0.5, y, cell - 1, h, 2.5).fillOpacity(0.2 + 0.8 * (v / max)).fill(C.brand).restore();
    });
  });
  const ay = top + 7 * (h + 2) + 3;
  [0, 6, 12, 18, 23].forEach((hr) => {
    doc.font("regular").fontSize(7).fillColor(C.muted).text(`${String(hr).padStart(2, "0")}h`, left + labelW + hr * cell - 6, ay, { width: cell + 12, align: "center", lineBreak: false });
  });
  doc.x = left;
  doc.y = ay + 18;
}

/**
 * A table: columns [{ header, width (share), align, value(row), render? }].
 * The header row is tinted and repeats when the table runs onto a new page.
 */
function table(doc, columns, rows, { empty = "Nothing to show.", rowHeight = 22, fontSize = 8.5 } = {}) {
  const left = doc.page.margins.left;
  const width = contentWidth(doc);
  const total = columns.reduce((s, c) => s + c.width, 0);
  const widths = columns.map((c) => (c.width / total) * width);
  const header = () => {
    const y = doc.y;
    doc.save().roundedRect(left, y, width, 20, 6).fill(C.subtle).restore();
    let x = left;
    columns.forEach((c, i) => {
      oneLine(doc, c.header.toUpperCase(), x + 8, y + 6.5, { width: widths[i] - 16, size: 7.5, font: "semibold", color: C.muted, align: c.align ?? "left", spacing: 0.4 });
      x += widths[i];
    });
    doc.y = y + 24;
  };
  ensureSpace(doc, 20 + rowHeight * Math.min(rows.length || 1, 3));
  header();
  if (rows.length === 0) {
    doc.font("regular").fontSize(9).fillColor(C.muted).text(empty, left + 8, doc.y + 4);
    doc.moveDown(1);
    return;
  }
  rows.forEach((row, r) => {
    if (ensureSpace(doc, rowHeight)) header();
    const y = doc.y;
    let x = left;
    columns.forEach((c, i) => {
      if (c.render) c.render(doc, row, { x: x + 8, y, width: widths[i] - 16, height: rowHeight });
      else
        oneLine(doc, c.value(row) ?? "", x + 8, y + (rowHeight - fontSize) / 2 - 1, {
          width: widths[i] - 16,
          size: fontSize,
          font: c.bold ? "medium" : "regular",
          color: c.muted ? C.muted : C.ink,
          align: c.align ?? "left",
        });
      x += widths[i];
    });
    if (r < rows.length - 1) doc.moveTo(left + 8, y + rowHeight).lineTo(left + width - 8, y + rowHeight).lineWidth(0.4).strokeColor(C.line).stroke();
    doc.y = y + rowHeight;
  });
  doc.x = left;
  doc.moveDown(0.6);
}

/** stats: from db/statistics.js; filters: the words for what was chosen. */
export async function statisticsPdf(stats, { filters = [], generatedBy }) {
  const { period, kpis } = stats;
  const range = `${formatDate(period.from)} – ${formatDate(period.to)}`;
  const doc = newDocument({ title: `Sales and orders · ${range}`, footer: `Servia · Sales and orders · ${range}` });
  drawHead(doc, { right: `Generated ${formatShortDateTime(new Date())} UTC`, line: generatedBy ? `Prepared for ${generatedBy}` : undefined });
  const left = doc.page.margins.left;
  const width = contentWidth(doc);

  eyebrow(doc, "Sales and orders");
  doc.font("semibold").fontSize(26).fillColor(C.ink).text(range, left, doc.y, { width });
  doc.font("regular").fontSize(10).fillColor(C.muted).text(`${period.days} day${period.days === 1 ? "" : "s"} · orders placed in the period, in local time · sales count completed orders`, left, doc.y + 2);
  doc.moveDown(0.8);
  let cx = left;
  (filters.length ? filters : ["Every branch", "Every way of ordering"]).forEach((f) => {
    cx += chip(doc, f, { x: cx, y: doc.y, color: C.ink2, fill: C.subtle }) + 6;
  });
  doc.y += 30;

  kpiGrid(doc, [
    { label: "Sales", value: rwf(kpis.sales), note: `${kpis.completed} completed order${kpis.completed === 1 ? "" : "s"}` },
    { label: "Orders", value: String(kpis.orders), note: `${kpis.stillOpen} still in progress` },
    { label: "Average order", value: kpis.averageOrder === null ? "–" : rwf(kpis.averageOrder), note: "Per completed order" },
    { label: "Cancelled", value: String(kpis.cancelled), note: kpis.cancelledPercent === null ? "No orders" : `${kpis.cancelledPercent}% of the orders` },
    { label: "Dishes sold", value: String(kpis.dishesSold), note: `${kpis.customers} customer${kpis.customers === 1 ? "" : "s"}` },
    { label: "To accept", value: mins(kpis.toAcceptMinutes), note: "Average, from placing" },
    { label: "To prepare", value: mins(kpis.toPrepareMinutes), note: "Accepted to ready" },
    { label: "Ready on time", value: kpis.onTimePercent === null ? "–" : `${kpis.onTimePercent}%`, note: "As told to the customer" },
  ]);

  sectionTitle(doc, "Sales", "Sales, day by day", "Completed orders, in RWF, by the day they were placed.");
  dailyChart(doc, stats.byDay);

  ensureSpace(doc, 7 * 17 + 140);
  sectionTitle(doc, "When", "Days and hours with the most orders", "Orders by weekday and hour of the day, local time, cancelled ones left out. The darker, the more.");
  weekHourGrid(doc, stats.byWeekHour);

  sectionTitle(doc, "Where", "By branch");
  table(
    doc,
    [
      { header: "Branch", width: 3.6, value: (b) => b.name, bold: true },
      { header: "Orders", width: 1.3, align: "right", value: (b) => b.orders },
      { header: "Done", width: 1.2, align: "right", value: (b) => b.completed },
      { header: "Cancelled", width: 1.9, align: "right", value: (b) => b.cancelled },
      { header: "Sales", width: 2.4, align: "right", value: (b) => rwf(b.sales) },
      { header: "To prepare", width: 1.7, align: "right", value: (b) => mins(b.toPrepareMinutes) },
    ],
    stats.byBranch,
    { empty: "No orders in this period." },
  );

  sectionTitle(doc, "How", "By way of ordering");
  table(
    doc,
    [
      { header: "Way", width: 4, value: (m) => MODE[m.mode], bold: true },
      { header: "Orders", width: 1.4, align: "right", value: (m) => m.orders },
      { header: "Done", width: 1.4, align: "right", value: (m) => m.completed },
      { header: "Cancelled", width: 1.5, align: "right", value: (m) => m.cancelled },
      { header: "Sales", width: 2.4, align: "right", value: (m) => rwf(m.sales) },
    ],
    stats.byMode,
  );

  sectionTitle(doc, "What", "Best-selling dishes", "From completed orders, by how many were sold.");
  table(
    doc,
    [
      { header: "Dish", width: 5, value: (d) => d.name, bold: true },
      { header: "Sold", width: 1.3, align: "right", value: (d) => d.quantity },
      { header: "In orders", width: 1.5, align: "right", value: (d) => d.orders },
      { header: "Sales", width: 2.4, align: "right", value: (d) => rwf(d.sales) },
    ],
    stats.topDishes,
    { empty: "No dish was sold in this period." },
  );

  sectionTitle(doc, "What", "By category");
  table(
    doc,
    [
      { header: "Category", width: 5, value: (c) => c.name, bold: true },
      { header: "Sold", width: 1.5, align: "right", value: (c) => c.quantity },
      { header: "Sales", width: 2.4, align: "right", value: (c) => rwf(c.sales) },
    ],
    stats.byCategory,
    { empty: "No dish was sold in this period." },
  );

  sectionTitle(doc, "Cancellations", "Why orders were cancelled");
  table(
    doc,
    [
      { header: "Reason", width: 7, value: (r) => r.reason },
      { header: "Orders", width: 1.5, align: "right", value: (r) => r.orders },
    ],
    stats.cancelReasons,
    { empty: "No order was cancelled in this period." },
  );

  doc.addPage();
  eyebrow(doc, "Orders");
  doc.font("semibold").fontSize(15).fillColor(C.ink).text(`The ${stats.orders.length} order${stats.orders.length === 1 ? "" : "s"} in the period`);
  if (stats.truncated) doc.font("regular").fontSize(9).fillColor(C.warning).text("Only the newest 2,000 are listed; narrow the period or the filters to see the rest.");
  doc.moveDown(0.8);
  table(
    doc,
    [
      { header: "Ref.", width: 1.6, value: (o) => o.reference, muted: true },
      { header: "Branch", width: 2.2, value: (o) => o.branchName, bold: true },
      { header: "Way", width: 1.7, value: (o) => MODE[o.mode] },
      {
        header: "Status",
        width: 2,
        render: (d, o, box) => {
          const [color, fill] = STATUS_TONE[o.status];
          chip(d, STATUS[o.status], { x: box.x, y: box.y + 3, color, fill });
        },
      },
      { header: "Payment", width: 1.5, value: (o) => PAYMENT[o.paymentStatus], muted: true },
      { header: "Total", width: 2, align: "right", value: (o) => rwf(o.total) },
      { header: "Placed", width: 1.8, align: "right", value: (o) => formatShortDateTime(new Date(new Date(o.createdAt).getTime() + period.utcOffsetMinutes * 60_000)).split(",")[0], muted: true },
    ],
    stats.orders,
    { empty: "No orders were placed in this period.", rowHeight: 22, fontSize: 8 },
  );

  return pdfBuffer(doc);
}
