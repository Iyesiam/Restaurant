import ExcelJS from "exceljs";

// Sales and orders as an Excel workbook: a summary sheet, then one sheet per
// breakdown and one with every order, each with a styled header row that
// stays in view, filters on, and real numbers and dates (sortable).

const INK = "FF171614";
const BRAND = "FFE5480F";
const SUBTLE = "FFF4F4F1";
const MUTED = "FF6F6D67";
const RWF = '#,##0 "RWF"';
export const MODE = { dine_in: "At the table", pickup: "Pick-up", delivery: "Delivery" };
export const STATUS = { placed: "New", accepted: "Accepted", preparing: "Preparing", ready: "Ready", on_the_way: "On the way", completed: "Done", cancelled: "Cancelled" };
export const PAYMENT = { unpaid: "Not paid", paid: "Paid", refunded: "Refunded" };
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** A sheet of rows: columns [{ header, key, width, numFmt }]. */
function dataSheet(book, name, columns, rows) {
  const sheet = book.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = columns.map((c) => ({ header: c.header, key: c.key, width: c.width ?? 16, style: c.numFmt ? { numFmt: c.numFmt } : {} }));
  const head = sheet.getRow(1);
  head.font = { bold: true, color: { argb: "FFFFFFFF" }, name: "Calibri", size: 11 };
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: INK } };
  head.alignment = { vertical: "middle" };
  head.height = 22;
  rows.forEach((row) => sheet.addRow(row));
  sheet.eachRow((r, i) => {
    if (i > 1 && i % 2 === 0) r.fill = { type: "pattern", pattern: "solid", fgColor: { argb: SUBTLE } };
  });
  if (rows.length) sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  return sheet;
}

const asDate = (v) => (v ? new Date(v) : null);
const dash = (v) => (v === null || v === undefined ? "–" : v);

export async function statisticsWorkbook(stats, { filters = [], generatedBy }) {
  const book = new ExcelJS.Workbook();
  book.creator = "Servia";
  book.created = new Date();
  const { period, kpis } = stats;

  // Summary
  const s = book.addWorksheet("Summary", { views: [{ showGridLines: false }] });
  s.columns = [{ width: 36 }, { width: 18 }, { width: 54 }];
  s.addRow(["Servia · Sales and orders"]).font = { bold: true, size: 18, color: { argb: INK } };
  s.addRow([`${period.from} to ${period.to} (${period.days} days, local time)`]).font = { size: 12, color: { argb: MUTED } };
  s.addRow([`Filters: ${filters.length ? filters.join(" · ") : "every branch, every way of ordering"}`]).font = { color: { argb: MUTED } };
  s.addRow([`Generated ${new Date().toISOString().replace("T", " ").slice(0, 16)} UTC${generatedBy ? ` for ${generatedBy}` : ""}`]).font = { color: { argb: MUTED } };
  s.addRow([]);
  const head = s.addRow(["Measure", "Value", "What it counts"]);
  head.font = { bold: true, color: { argb: "FFFFFFFF" } };
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: INK } };
  const lines = [
    ["Sales (RWF)", kpis.sales, "Completed orders, delivery fees included", RWF],
    ["Orders", kpis.orders, "Placed in the period"],
    ["Completed", kpis.completed, "Served, collected or delivered"],
    ["Cancelled", kpis.cancelled, kpis.cancelledPercent === null ? "" : `${kpis.cancelledPercent}% of the orders`],
    ["Still in progress", kpis.stillOpen, "Not finished yet"],
    ["Average order (RWF)", dash(kpis.averageOrder), "Sales divided by completed orders", RWF],
    ["Dishes sold", kpis.dishesSold, "In completed orders"],
    ["Customers", kpis.customers, "Different accounts or phone numbers with a completed order"],
    ["Delivery fees (RWF)", kpis.deliveryFees, "Included in the sales", RWF],
    ["Done but not paid (RWF)", kpis.unpaidDone, "Completed orders not marked paid", RWF],
    ["Refunded orders", kpis.refunded, ""],
    ["Average minutes to accept", dash(kpis.toAcceptMinutes), "From placing the order to the branch accepting it"],
    ["Average minutes to prepare", dash(kpis.toPrepareMinutes), "From accepting to ready (orders for later left out)"],
    ["Average minutes to finish", dash(kpis.toCompleteMinutes), "From placing to served, collected or delivered"],
    ["Ready on time (%)", dash(kpis.onTimePercent), "Ready by the time the customer was told"],
  ];
  lines.forEach(([a, b, c, fmt], i) => {
    const row = s.addRow([a, b, c]);
    row.getCell(2).font = { bold: true, color: { argb: i === 0 ? BRAND : INK } };
    if (fmt && typeof b === "number") row.getCell(2).numFmt = fmt;
    row.getCell(3).font = { color: { argb: MUTED } };
    if (i % 2) row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: SUBTLE } };
  });
  s.addRow([]);
  s.addRow(["Way of ordering", "Orders", "Sales (RWF)"]).font = { bold: true };
  stats.byMode.forEach((x) => {
    const r = s.addRow([MODE[x.mode], x.orders, x.sales]);
    r.getCell(3).numFmt = RWF;
    r.getCell(3).alignment = { horizontal: "left" };
  });
  s.addRow([]);
  s.addRow(["Where they stand now", "Orders"]).font = { bold: true };
  stats.byStatus.forEach((x) => s.addRow([STATUS[x.status], x.orders]));

  dataSheet(
    book,
    "Orders",
    [
      { header: "Reference", key: "reference", width: 12 },
      { header: "Branch", key: "branchName", width: 18 },
      { header: "Way", key: "mode", width: 13 },
      { header: "Status", key: "status", width: 12 },
      { header: "Customer", key: "customerName", width: 22 },
      { header: "Phone", key: "customerPhone", width: 14 },
      { header: "Dishes", key: "dishes", width: 8 },
      { header: "Food (RWF)", key: "subtotal", width: 12, numFmt: "#,##0" },
      { header: "Delivery (RWF)", key: "deliveryFee", width: 13, numFmt: "#,##0" },
      { header: "Total (RWF)", key: "total", width: 12, numFmt: "#,##0" },
      { header: "Paid at", key: "paymentMethod", width: 12 },
      { header: "Payment", key: "paymentStatus", width: 10 },
      { header: "Placed (UTC)", key: "createdAt", width: 18, numFmt: "yyyy-mm-dd hh:mm" },
      { header: "Ready (UTC)", key: "readyAt", width: 18, numFmt: "yyyy-mm-dd hh:mm" },
      { header: "Finished (UTC)", key: "completedAt", width: 18, numFmt: "yyyy-mm-dd hh:mm" },
      { header: "Cancelled because", key: "cancelReason", width: 30 },
    ],
    stats.orders.map((o) => ({
      ...o,
      mode: MODE[o.mode],
      status: STATUS[o.status],
      paymentMethod: o.paymentMethod === "counter" ? "Counter" : "On delivery",
      paymentStatus: PAYMENT[o.paymentStatus],
      createdAt: asDate(o.createdAt),
      readyAt: asDate(o.readyAt),
      completedAt: asDate(o.completedAt),
    })),
  );

  dataSheet(
    book,
    "Dishes",
    [
      { header: "Dish", key: "name", width: 30 },
      { header: "Sold", key: "quantity", width: 9 },
      { header: "In orders", key: "orders", width: 10 },
      { header: "Sales (RWF)", key: "sales", width: 14, numFmt: "#,##0" },
    ],
    stats.topDishes,
  );

  dataSheet(
    book,
    "Categories",
    [
      { header: "Category", key: "name", width: 30 },
      { header: "Sold", key: "quantity", width: 9 },
      { header: "Sales (RWF)", key: "sales", width: 14, numFmt: "#,##0" },
    ],
    stats.byCategory,
  );

  dataSheet(
    book,
    "Branches",
    [
      { header: "Branch", key: "name", width: 22 },
      { header: "Orders", key: "orders", width: 9 },
      { header: "Completed", key: "completed", width: 11 },
      { header: "Cancelled", key: "cancelled", width: 11 },
      { header: "Sales (RWF)", key: "sales", width: 14, numFmt: "#,##0" },
      { header: "Avg. minutes to prepare", key: "toPrepareMinutes", width: 22 },
    ],
    stats.byBranch,
  );

  // weekday × hour, local time
  const when = dataSheet(
    book,
    "When",
    [{ header: "Day", key: "day", width: 12 }, ...Array.from({ length: 24 }, (_, h) => ({ header: `${String(h).padStart(2, "0")}h`, key: `h${h}`, width: 5 })), { header: "Total", key: "total", width: 8 }],
    stats.byWeekHour.map((hours, i) => ({ day: WEEKDAYS[i], ...Object.fromEntries(hours.map((v, h) => [`h${h}`, v])), total: hours.reduce((a, b) => a + b, 0) })),
  );
  when.getColumn("total").font = { bold: true };

  dataSheet(
    book,
    "By day",
    [
      { header: "Day", key: "day", width: 13, numFmt: "yyyy-mm-dd" },
      { header: "Orders", key: "orders", width: 10 },
      { header: "Completed", key: "completed", width: 11 },
      { header: "Sales (RWF)", key: "sales", width: 14, numFmt: "#,##0" },
    ],
    stats.byDay.map((d) => ({ ...d, day: new Date(`${d.day}T00:00:00Z`) })),
  );

  dataSheet(
    book,
    "Cancellations",
    [
      { header: "Reason", key: "reason", width: 44 },
      { header: "Orders", key: "orders", width: 10 },
    ],
    stats.cancelReasons,
  );

  return Buffer.from(await book.xlsx.writeBuffer());
}
