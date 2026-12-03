// Statistics: sales and orders over a period, by branch and way of ordering,
// on the page and as Excel and PDF files, for head office only.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { ROLE } from "../src/config/permissions.js";
import { startSuite } from "./helpers.js";

const { api, userWithRole, makeBranch, makeDish, stop, baseUrl } = await startSuite();
after(stop);

let admin;
let waiter;
let branch;
let otherBranch;
// a period around today that holds whatever "today" is in local time
const day = (offset) => new Date(Date.now() + offset * 86400_000).toISOString().slice(0, 10);
const PERIOD = `from=${day(-1)}&to=${day(1)}`;

const place = (body) => api("POST", "/public/orders", { body: { name: "Ana", phone: "0788123456", ...body } });
const move = (id, status, token) => api("PUT", `/admin/orders/${id}/status`, { token, body: { status, comment: status === "cancelled" ? "Ran out of buns" : undefined } });
const idOf = async (res) => (await api("GET", `/admin/orders?search=${res.body.order.reference}`, { token: admin.token })).body.orders[0].id;
const finish = async (id, token) => {
  for (const s of ["accepted", "preparing", "ready", "completed"]) {
    const r = await move(id, s, token);
    assert.equal(r.status, 200, `${s}: ${JSON.stringify(r.body)}`);
  }
};

before(async () => {
  admin = await userWithRole("boss", ROLE.ADMIN);
  branch = await makeBranch(admin.token, { name: "Kimironko" });
  otherBranch = await makeBranch(admin.token, { name: "Remera" });
  waiter = await userWithRole("waiter", ROLE.AGENT, { branchId: branch.id });
  const burger = await makeDish(admin.token, { name: "Beef burger", price: 6500 });
  const soda = await makeDish(admin.token, { name: "Soda", category: "Drinks", price: 1000 });

  // Kimironko: two pick-ups completed (13,000 + 2,000), one cancelled, one still new
  const a = await place({ mode: "pickup", branchId: branch.id, items: [{ dishId: burger.id, quantity: 2 }] });
  const b = await place({ mode: "pickup", branchId: branch.id, phone: "0788999000", items: [{ dishId: soda.id, quantity: 2 }] });
  const c = await place({ mode: "pickup", branchId: branch.id, items: [{ dishId: soda.id, quantity: 1 }] });
  await place({ mode: "pickup", branchId: branch.id, items: [{ dishId: soda.id, quantity: 1 }] });
  await finish(await idOf(a), waiter.token);
  await finish(await idOf(b), waiter.token);
  assert.equal((await move(await idOf(c), "cancelled", waiter.token)).status, 200);
  // Remera: one delivery completed, 6,500 + 1,000 fee
  const d = await place({ mode: "delivery", branchId: otherBranch.id, address: "KG 11 Ave", latitude: -1.9441, longitude: 30.0709, items: [{ dishId: burger.id, quantity: 1 }] });
  assert.equal(d.status, 201, JSON.stringify(d.body));
  await finish(await idOf(d), admin.token);
});

test("the headline numbers: sales count completed orders, fees included", async () => {
  const res = await api("GET", `/admin/statistics?${PERIOD}`, { token: admin.token });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const { kpis } = res.body;
  assert.equal(kpis.orders, 5);
  assert.equal(kpis.completed, 3);
  assert.equal(kpis.cancelled, 1);
  assert.equal(kpis.cancelledPercent, 20);
  assert.equal(kpis.stillOpen, 1);
  assert.equal(kpis.sales, 13000 + 2000 + 7500);
  assert.equal(kpis.averageOrder, 7500);
  assert.equal(kpis.deliveryFees, 1000);
  assert.equal(kpis.dishesSold, 5);
  assert.equal(kpis.customers, 2);
  assert.equal(res.body.byDay.length, 3);
  assert.equal(res.body.byDay.reduce((t, d) => t + d.sales, 0), 22500);
  assert.equal(res.body.byWeekHour.flat().reduce((t, v) => t + v, 0), 4);
  assert.deepEqual(res.body.byMode.map((m) => [m.mode, m.orders, m.sales]), [["dine_in", 0, 0], ["pickup", 4, 15000], ["delivery", 1, 7500]]);
  assert.deepEqual(res.body.byBranch.map((b) => [b.name, b.orders, b.sales]), [["Kimironko", 4, 15000], ["Remera", 1, 7500]]);
  assert.deepEqual(res.body.topDishes.map((d) => [d.name, d.quantity, d.sales]), [["Beef burger", 3, 19500], ["Soda", 2, 2000]]);
  assert.deepEqual(res.body.cancelReasons, [{ reason: "Ran out of buns", orders: 1 }]);
  assert.equal(res.body.orders.length, 5);
  assert.deepEqual(res.body.filters, []);
});

test("filters: a branch, a way of ordering, and the words that say so", async () => {
  const one = await api("GET", `/admin/statistics?${PERIOD}&branchId=${otherBranch.id}`, { token: admin.token });
  assert.equal(one.body.kpis.orders, 1);
  assert.equal(one.body.kpis.sales, 7500);
  assert.deepEqual(one.body.filters, ["Remera"]);
  const pickups = await api("GET", `/admin/statistics?${PERIOD}&mode=pickup`, { token: admin.token });
  assert.equal(pickups.body.kpis.orders, 4);
  assert.deepEqual(pickups.body.filters, ["Pick-up"]);
  assert.equal((await api("GET", `/admin/statistics?${PERIOD}&mode=drone`, { token: admin.token })).status, 400);
  assert.equal((await api("GET", `/admin/statistics?${PERIOD}&branchId=99999`, { token: admin.token })).status, 400);
});

test("a period with nothing in it, and periods that make no sense", async () => {
  const empty = await api("GET", "/admin/statistics?from=2020-01-01&to=2020-01-31", { token: admin.token });
  assert.equal(empty.status, 200);
  assert.equal(empty.body.kpis.orders, 0);
  assert.equal(empty.body.kpis.averageOrder, null);
  assert.equal(empty.body.byDay.length, 31);
  assert.equal((await api("GET", "/admin/statistics?from=2026-02-30", { token: admin.token })).status, 400);
  assert.equal((await api("GET", `/admin/statistics?from=${day(1)}&to=${day(-1)}`, { token: admin.token })).status, 400);
  assert.equal((await api("GET", "/admin/statistics?from=2020-01-01&to=2022-01-01", { token: admin.token })).status, 400);
});

test("statistics are for head office only", async () => {
  assert.equal((await api("GET", "/admin/statistics", { token: waiter.token })).status, 403);
  assert.equal((await api("GET", "/admin/statistics")).status, 401);
});

test("the Excel file opens, with every order", async () => {
  const res = await fetch(`${baseUrl}/admin/statistics/export.xlsx?${PERIOD}`, { headers: { Authorization: `Bearer ${admin.token}` } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-disposition"), /Servia-Sales-.*\.xlsx/);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(Buffer.from(await res.arrayBuffer()));
  assert.deepEqual(
    book.worksheets.map((s) => s.name),
    ["Summary", "Orders", "Dishes", "Categories", "Branches", "When", "By day", "Cancellations"],
  );
  assert.equal(book.getWorksheet("Orders").rowCount, 6);
  assert.equal(book.getWorksheet("Branches").rowCount, 3);
});

test("the PDF is a PDF", async () => {
  const res = await fetch(`${baseUrl}/admin/statistics/export.pdf?${PERIOD}`, { headers: { Authorization: `Bearer ${admin.token}` } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/pdf");
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
});
