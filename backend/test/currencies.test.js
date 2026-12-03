// Currencies: head office keeps the rates; customers see which ones they can switch to.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { ROLE } from "../src/config/permissions.js";
import { startSuite } from "./helpers.js";

const { api, userWithRole, stop } = await startSuite();
after(stop);

let admin;
let staff;

before(async () => {
  admin = await userWithRole("manager", ROLE.ADMIN);
  staff = await userWithRole("waiter", ROLE.AGENT);
});

test("with no rates, customers see prices in RWF only", async () => {
  const res = await api("GET", "/public/currencies");
  assert.deepEqual(res.body.currencies, [{ code: "RWF", name: "Rwandan franc", rwfPerUnit: 1 }]);
});

test("head office adds and updates rates; customers see the active ones, USD first", async () => {
  const usd = await api("PUT", "/admin/exchange-rates/usd", { token: admin.token, body: { rwfPerUnit: 1450 } });
  assert.equal(usd.status, 201);
  await api("PUT", "/admin/exchange-rates/EUR", { token: admin.token, body: { rwfPerUnit: 1580 } });
  await api("PUT", "/admin/exchange-rates/KES", { token: admin.token, body: { rwfPerUnit: 11.2, isActive: false } });
  const updated = await api("PUT", "/admin/exchange-rates/USD", { token: admin.token, body: { rwfPerUnit: 1460 } });
  assert.equal(updated.status, 200);
  const res = await api("GET", "/public/currencies");
  assert.deepEqual(res.body.currencies.map((c) => [c.code, c.rwfPerUnit]), [["RWF", 1], ["USD", 1460], ["EUR", 1580]]);
  const all = await api("GET", "/admin/exchange-rates", { token: admin.token });
  assert.equal(all.body.rates.length, 3);
  assert.equal(all.body.rates[0].updatedByName, "Manager Tester");
});

test("rates are checked, and only head office keeps them", async () => {
  assert.equal((await api("PUT", "/admin/exchange-rates/RWF", { token: admin.token, body: { rwfPerUnit: 1 } })).status, 400);
  assert.equal((await api("PUT", "/admin/exchange-rates/XYZ", { token: admin.token, body: { rwfPerUnit: 1 } })).status, 400);
  assert.equal((await api("PUT", "/admin/exchange-rates/GBP", { token: admin.token, body: { rwfPerUnit: -2 } })).status, 400);
  assert.equal((await api("PUT", "/admin/exchange-rates/GBP", { token: staff.token, body: { rwfPerUnit: 1800 } })).status, 403);
  assert.equal((await api("DELETE", "/admin/exchange-rates/EUR", { token: admin.token })).status, 200);
  assert.deepEqual((await api("GET", "/public/currencies")).body.currencies.map((c) => c.code), ["RWF", "USD"]);
});
