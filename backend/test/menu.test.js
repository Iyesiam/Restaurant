// Branches, their tables and QR codes, the menu with each branch's own
// version of it, and dish photos.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { ROLE } from "../src/config/permissions.js";
import { startSuite } from "./helpers.js";

const { api, userWithRole, makeBranch, makeDish, stop, baseUrl } = await startSuite();
after(stop);

let admin;
let cook;
let customer;
let main;
let other;

// the smallest real PNG: a 1×1 pixel
const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000" + "1f15c4890000000d49444154789c6360000000020001e221bc330000000049454e44ae426082", "hex");

async function upload(token, bytes, name) {
  const form = new FormData();
  form.append("file", new Blob([bytes]), name);
  const res = await fetch(`${baseUrl}/files`, { method: "POST", headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form });
  return { status: res.status, body: await res.json() };
}

before(async () => {
  admin = await userWithRole("manager", ROLE.ADMIN);
  main = await makeBranch(admin.token, { name: "Kimironko" });
  other = await makeBranch(admin.token, { name: "Remera" });
  cook = await userWithRole("cook", ROLE.AGENT, { branchId: main.id });
  customer = await userWithRole("guest", ROLE.CUSTOMER);
});

test("head office creates branches; customers see them with whether they take orders now", async () => {
  assert.equal(main.slug, "kimironko");
  assert.equal(main.state.acceptingOrders, true);
  const res = await api("GET", "/public/branches");
  assert.deepEqual(res.body.branches.map((b) => b.name), ["Kimironko", "Remera"]);
  assert.deepEqual(res.body.branches[0].modes, { dineIn: true, pickup: true, delivery: true });
  assert.equal(res.body.branches[0].delivery.fee, 1000);
});

test("a branch needs a way to order, and delivery needs a place and a radius; names are unique", async () => {
  const none = await api("POST", "/admin/branches", { token: admin.token, body: { name: "Nyamirambo", dineIn: false, pickup: false, delivery: false } });
  assert.equal(none.status, 400);
  const noMap = await api("POST", "/admin/branches", { token: admin.token, body: { name: "Nyamirambo", delivery: true } });
  assert.equal(noMap.status, 400);
  const twice = await api("POST", "/admin/branches", { token: admin.token, body: { name: "Kimironko" } });
  assert.equal(twice.status, 409);
  const badHours = await api("POST", "/admin/branches", { token: admin.token, body: { name: "Gisozi", hours: [{ weekday: 9, opens: "08:00", closes: "20:00" }] } });
  assert.equal(badHours.status, 400);
  // staff cannot make branches
  assert.equal((await api("POST", "/admin/branches", { token: cook.token, body: { name: "Gisozi" } })).status, 403);
});

test("tables get QR codes that open their branch's menu; a new code retires the old one", async () => {
  const added = await api("POST", `/admin/branches/${main.id}/tables`, { token: admin.token, body: { count: 3 } });
  assert.equal(added.status, 201);
  assert.deepEqual(added.body.tables.map((t) => t.label), ["Table 1", "Table 2", "Table 3"]);
  const [first] = added.body.tables;
  assert.match(first.qrKey, /^[\w-]{16}$/);

  const opened = await api("GET", `/public/tables/${first.qrKey}`);
  assert.equal(opened.status, 200);
  assert.equal(opened.body.table.label, "Table 1");
  assert.equal(opened.body.branch.name, "Kimironko");

  const renewed = await api("PUT", `/admin/branches/${main.id}/tables/${first.id}/new-qr`, { token: admin.token });
  assert.notEqual(renewed.body.tables[0].qrKey, first.qrKey);
  assert.equal((await api("GET", `/public/tables/${first.qrKey}`)).status, 404);
  assert.equal((await api("GET", `/public/tables/${renewed.body.tables[0].qrKey}`)).status, 200);

  const same = await api("POST", `/admin/branches/${main.id}/tables`, { token: admin.token, body: { label: "Table 2" } });
  assert.equal(same.status, 409);
});

test("the menu: dishes with options, shown on every branch's menu", async () => {
  const burger = await makeDish(admin.token, {
    name: "Beef burger",
    category: "Burgers",
    price: 6500,
    optionGroups: [
      { name: "Size", minChoices: 1, maxChoices: 1, choices: [{ name: "Regular" }, { name: "Large", priceDelta: 1500 }] },
      { name: "Extras", minChoices: 0, maxChoices: 2, choices: [{ name: "Cheese", priceDelta: 500 }, { name: "Egg", priceDelta: 500 }, { name: "Bacon", priceDelta: 1000 }] },
    ],
  });
  assert.equal(burger.optionGroups.length, 2);
  const menu = await api("GET", "/public/branches/kimironko");
  const dish = menu.body.categories.find((c) => c.name === "Burgers").dishes[0];
  assert.equal(dish.price, 6500);
  assert.deepEqual(dish.optionGroups.map((g) => g.name), ["Size", "Extras"]);
  assert.equal(dish.soldOut, false);

  // a choice may not take the price below zero, and a group's limits must make sense
  const negative = await api("POST", "/admin/menu/dishes", { token: admin.token, body: { name: "Water", price: 500, categoryId: burger.categoryId, optionGroups: [{ name: "Size", choices: [{ name: "Small", priceDelta: -800 }] }] } });
  assert.equal(negative.status, 400);
  const limits = await api("POST", "/admin/menu/dishes", { token: admin.token, body: { name: "Water", price: 500, categoryId: burger.categoryId, optionGroups: [{ name: "Size", minChoices: 3, choices: [{ name: "Small" }] }] } });
  assert.equal(limits.status, 400);
});

test("each branch: its own price, dishes it does not serve, and sold out (staff, own branch only)", async () => {
  const tea = await makeDish(admin.token, { name: "African tea", category: "Drinks", price: 1500 });
  const fish = await makeDish(admin.token, { name: "Grilled tilapia", category: "Mains", price: 9000 });

  // head office: Remera charges more for tea and does not serve tilapia
  await api("PUT", `/admin/menu/branches/${other.id}/dishes/${tea.id}`, { token: admin.token, body: { price: 2000 } });
  await api("PUT", `/admin/menu/branches/${other.id}/dishes/${fish.id}`, { token: admin.token, body: { isListed: false } });
  const remera = (await api("GET", "/public/branches/remera")).body.categories.flatMap((c) => c.dishes);
  assert.equal(remera.find((d) => d.name === "African tea").price, 2000);
  assert.equal(remera.some((d) => d.name === "Grilled tilapia"), false);
  const kimironko = (await api("GET", "/public/branches/kimironko")).body.categories.flatMap((c) => c.dishes);
  assert.equal(kimironko.find((d) => d.name === "African tea").price, 1500);

  // the cook marks tilapia sold out at Kimironko, not at Remera; cannot change prices
  const sold = await api("PUT", `/admin/menu/branches/${main.id}/dishes/${fish.id}`, { token: cook.token, body: { soldOut: true } });
  assert.equal(sold.status, 200);
  assert.equal((await api("GET", "/public/branches/kimironko")).body.categories.flatMap((c) => c.dishes).find((d) => d.name === "Grilled tilapia").soldOut, true);
  assert.equal((await api("PUT", `/admin/menu/branches/${other.id}/dishes/${tea.id}`, { token: cook.token, body: { soldOut: true } })).status, 403);
  assert.equal((await api("PUT", `/admin/menu/branches/${main.id}/dishes/${tea.id}`, { token: cook.token, body: { price: 100 } })).status, 403);

  // a category switched off takes its dishes off every menu
  await api("PUT", `/admin/menu/categories/${tea.categoryId}/deactivate`, { token: admin.token });
  assert.equal((await api("GET", "/public/branches/kimironko")).body.categories.some((c) => c.name === "Drinks"), false);
  await api("PUT", `/admin/menu/categories/${tea.categoryId}/activate`, { token: admin.token });
});

test("dish photos: head office uploads real images only; anyone sees them; a photo is used once", async () => {
  assert.equal((await upload(cook.token, PNG, "dish.png")).status, 403);
  assert.equal((await upload(null, PNG, "dish.png")).status, 401);
  const fake = await upload(admin.token, Buffer.from("not really a picture"), "dish.png");
  assert.equal(fake.status, 400);
  assert.equal((await upload(admin.token, PNG, "menu.pdf")).status, 400);

  const up = await upload(admin.token, PNG, "chips.png");
  assert.equal(up.status, 201);
  const chips = await makeDish(admin.token, { name: "Chips", category: "Sides", price: 2000, photo: { id: up.body.file.id, claimToken: up.body.file.claimToken } });
  assert.equal(chips.photoUrl, `/api/files/${up.body.file.id}`);

  const file = await fetch(`${baseUrl}/files/${up.body.file.id}`);
  assert.equal(file.status, 200);
  assert.equal(file.headers.get("content-type"), "image/png");

  // the same upload cannot be attached to another dish
  const again = await api("POST", "/admin/menu/dishes", { token: admin.token, body: { name: "Chips large", price: 3000, categoryId: chips.categoryId, photo: { id: up.body.file.id, claimToken: up.body.file.claimToken } } });
  assert.equal(again.status, 400);
  // saving the dish again keeps its photo
  const kept = await api("PUT", `/admin/menu/dishes/${chips.id}`, { token: admin.token, body: { name: "Chips", price: 2500, categoryId: chips.categoryId, photo: { id: up.body.file.id } } });
  assert.equal(kept.status, 200);
  assert.equal(kept.body.dish.photoUrl, chips.photoUrl);
});

test("staff pause their own branch's orders; customers see it", async () => {
  const paused = await api("PUT", `/admin/branches/${main.id}/pause`, { token: cook.token, body: { minutes: 30 } });
  assert.equal(paused.status, 200);
  assert.equal(paused.body.branch.state.paused, true);
  assert.equal(paused.body.branch.state.acceptingOrders, false);
  assert.equal((await api("PUT", `/admin/branches/${other.id}/pause`, { token: cook.token, body: { minutes: 30 } })).status, 403);
  await api("PUT", `/admin/branches/${main.id}/pause`, { token: cook.token, body: { minutes: 0 } });
  assert.equal((await api("GET", "/public/branches")).body.branches[0].state.acceptingOrders, true);
});

test("a deactivated branch leaves the list, and its tables' QR codes stop working", async () => {
  const tables = (await api("GET", `/admin/branches/${other.id}`, { token: admin.token })).body.tables;
  const t = tables[0] ?? (await api("POST", `/admin/branches/${other.id}/tables`, { token: admin.token, body: { label: "Bar 1" } })).body.tables[0];
  await api("PUT", `/admin/branches/${other.id}/deactivate`, { token: admin.token });
  assert.deepEqual((await api("GET", "/public/branches")).body.branches.map((b) => b.name), ["Kimironko"]);
  assert.equal((await api("GET", `/public/tables/${t.qrKey}`)).status, 404);
  await api("PUT", `/admin/branches/${other.id}/activate`, { token: admin.token });
  // customers cannot reach head office's pages
  assert.equal((await api("GET", "/admin/branches", { token: customer.token })).status, 403);
});

test("the landing page's highlights: popular dishes on sale somewhere, lowest price, where to get them", async () => {
  const star = await makeDish(admin.token, { name: "House platter", category: "Mains", price: 15000, isFeatured: true });
  const hidden = await makeDish(admin.token, { name: "Secret stew", category: "Mains", price: 8000 });
  await api("PUT", `/admin/menu/branches/${other.id}/dishes/${star.id}`, { token: admin.token, body: { price: 14000 } });
  // off both menus: not shown
  for (const b of [main, other]) await api("PUT", `/admin/menu/branches/${b.id}/dishes/${hidden.id}`, { token: admin.token, body: { isListed: false } });

  const res = await api("GET", "/public/highlights");
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.branches.map((b) => b.name).sort(), ["Kimironko", "Remera"]);
  const first = res.body.dishes[0];
  assert.equal(first.isFeatured, true);
  const platter = res.body.dishes.find((d) => d.name === "House platter");
  assert.equal(platter.price, 14000);
  assert.deepEqual(platter.branchSlugs, ["kimironko", "remera"]);
  assert.equal(res.body.dishes.some((d) => d.name === "Secret stew"), false);
  // sold out at one branch: only the other is offered
  await api("PUT", `/admin/menu/branches/${main.id}/dishes/${star.id}`, { token: admin.token, body: { soldOut: true } });
  assert.deepEqual((await api("GET", "/public/highlights")).body.dishes.find((d) => d.name === "House platter").branchSlugs, ["remera"]);
  await api("PUT", `/admin/menu/branches/${main.id}/dishes/${star.id}`, { token: admin.token, body: { soldOut: false } });
});
