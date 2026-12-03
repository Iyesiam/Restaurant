import { P } from "../config/permissions.js";
import { findBranch } from "../db/branches.js";
import {
  CATEGORY_ICONS,
  branchDishSettings,
  findCategory,
  findCategoryByName,
  findDish,
  findDishByName,
  insertCategory,
  insertDish,
  listCategories,
  listDishes,
  restoreCategory,
  restoreDish,
  setBranchDish,
  setCategoryActive,
  setDishActive,
  setOptions,
  softDeleteCategory,
  softDeleteDish,
  updateCategory,
  updateDish,
} from "../db/menu.js";
import { withTransaction } from "../db/pool.js";
import { resolvePhoto } from "../services/uploads.js";
import { HttpError } from "../utils/http.js";
import { oneOf, parseFlag, parseId, parseInteger, parseOptionalText, parsePaging, parsePrice, parseSearch, parseText } from "../utils/validate.js";

// The menu: head office keeps the categories and dishes (with their options,
// photos and prices) and decides what each branch serves and at what price.
// Branch staff mark their branch's dishes sold out and back.

// ── Categories ─────────────────────────────────────────

async function loadCategory(req, { deleted = false } = {}) {
  const category = await findCategory(parseId(req.params.id, "category id"), { includeDeleted: deleted });
  if (!category || !!category.deletedAt !== deleted) throw new HttpError(404, "Category not found");
  return category;
}

async function parseCategory(body, current = null) {
  const name = parseText(body.name, "A name", { min: 2, max: 80 });
  const taken = await findCategoryByName(name);
  if (taken && taken.id !== current?.id) throw new HttpError(409, taken.deletedAt ? "A deleted category already uses this name. Restore it instead." : "A category with this name already exists");
  return {
    name,
    icon: oneOf(body.icon, CATEGORY_ICONS, "icon", "plate"),
    sortOrder: parseInteger(body.sortOrder, "The order", { min: 0, max: 999, fallback: 0 }),
  };
}

// GET /admin/menu/categories?deleted=true
export async function getCategories(req, res) {
  res.json({ categories: await listCategories({ deleted: req.query.deleted === "true" }), icons: CATEGORY_ICONS });
}

// POST /admin/menu/categories { name, icon, sortOrder? }
export async function createCategory(req, res) {
  const id = await insertCategory(await parseCategory(req.body));
  res.status(201).json({ message: "Category created", category: await findCategory(id) });
}

export async function editCategory(req, res) {
  const category = await loadCategory(req);
  await updateCategory(category.id, await parseCategory(req.body, category));
  res.json({ message: "Category saved", category: await findCategory(category.id) });
}

export async function activateCategory(req, res) {
  const category = await loadCategory(req);
  await setCategoryActive(category.id, true);
  res.json({ message: `${category.name} is on the menu again`, category: await findCategory(category.id) });
}

// its dishes leave the menu with it
export async function deactivateCategory(req, res) {
  const category = await loadCategory(req);
  await setCategoryActive(category.id, false);
  res.json({ message: `${category.name} and its dishes are off the menu`, category: await findCategory(category.id) });
}

export async function deleteCategory(req, res) {
  const category = await loadCategory(req);
  if (category.dishCount > 0) throw new HttpError(409, `${category.name} still has ${category.dishCount} dish${category.dishCount === 1 ? "" : "es"}: move or delete them first`);
  await softDeleteCategory(category.id);
  res.json({ message: "Category deleted" });
}

export async function restoreDeletedCategory(req, res) {
  const category = await loadCategory(req, { deleted: true });
  await restoreCategory(category.id);
  res.json({ message: "Category restored (off the menu)", category: await findCategory(category.id) });
}

// ── Dishes ─────────────────────────────────────────────

async function loadDish(req, { deleted = false } = {}) {
  const dish = await findDish(parseId(req.params.id, "dish id"), { includeDeleted: deleted });
  if (!dish || !!dish.deletedAt !== deleted) throw new HttpError(404, "Dish not found");
  return dish;
}

/** Option groups from the form: [{ name, minChoices, maxChoices, choices: [{ name, priceDelta }] }]. */
function parseOptions(value) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 10) throw new HttpError(400, "A dish can have at most 10 option groups");
  return value.map((g, gi) => {
    const name = parseText(g?.name, `Option group ${gi + 1}'s name`, { max: 60 });
    if (!Array.isArray(g.choices) || g.choices.length < 1 || g.choices.length > 20) throw new HttpError(400, `"${name}" needs 1 to 20 choices`);
    const choices = g.choices.map((c, ci) => ({
      name: parseText(c?.name, `"${name}" choice ${ci + 1}`, { max: 60 }),
      priceDelta: parseInteger(c?.priceDelta, `The price of "${c?.name ?? ci + 1}"`, { min: -1_000_000, max: 1_000_000, fallback: 0 }),
    }));
    if (new Set(choices.map((c) => c.name.toLowerCase())).size !== choices.length) throw new HttpError(400, `"${name}" has the same choice twice`);
    const minChoices = parseInteger(g.minChoices, `"${name}": the fewest choices`, { min: 0, max: choices.length, fallback: 0 });
    const maxChoices = parseInteger(g.maxChoices, `"${name}": the most choices`, { min: 1, max: choices.length, fallback: 1 });
    if (minChoices > maxChoices) throw new HttpError(400, `"${name}": the fewest choices cannot be more than the most`);
    return { name, minChoices, maxChoices, choices };
  });
}

async function parseDish(body, current = null) {
  const name = parseText(body.name, "A name", { min: 2, max: 100 });
  const taken = await findDishByName(name);
  if (taken && taken.id !== current?.id) throw new HttpError(409, taken.deletedAt ? "A deleted dish already uses this name. Restore it instead." : "A dish with this name already exists");
  const category = await findCategory(parseId(body.categoryId, "category"));
  if (!category) throw new HttpError(400, "Choose a category");
  const fields = {
    categoryId: category.id,
    name,
    description: parseOptionalText(body.description, "The description", 500),
    price: parsePrice(body.price),
    calories: parseInteger(body.calories, "Calories", { min: 0, max: 10000, fallback: null }),
    serves: parseInteger(body.serves, "Serves", { min: 1, max: 50, fallback: null }),
    isVegetarian: parseFlag(body.isVegetarian, false),
    isSpicy: parseFlag(body.isSpicy, false),
    isFeatured: parseFlag(body.isFeatured, false),
    sortOrder: parseInteger(body.sortOrder, "The order", { min: 0, max: 999, fallback: 0 }),
  };
  const options = parseOptions(body.optionGroups);
  // no choice may bring the price below zero
  for (const g of options ?? []) for (const c of g.choices) if (fields.price + c.priceDelta < 0) throw new HttpError(400, `"${c.name}" would make the price below zero`);
  return { fields, options, photo: body.photo };
}

// GET /admin/menu/dishes?search=&categoryId=&active=&deleted=true&sort=order|name|price|createdAt|timesOrdered&order=&page=&limit=
export async function getDishes(req, res) {
  const active = req.query.active === "true" ? true : req.query.active === "false" ? false : undefined;
  res.json(
    await listDishes({
      search: parseSearch(req.query.search),
      categoryId: req.query.categoryId ? parseId(req.query.categoryId, "category") : undefined,
      active,
      deleted: req.query.deleted === "true",
      sort: req.query.sort,
      order: req.query.order,
      ...parsePaging(req.query, { defaultLimit: 50 }),
    }),
  );
}

export async function getDish(req, res) {
  res.json({ dish: await loadDish(req) });
}

// POST /admin/menu/dishes { categoryId, name, description?, price, calories?, serves?, isVegetarian?, isSpicy?, isFeatured?, sortOrder?, optionGroups?, photo? }
export async function createDish(req, res) {
  const { fields, options, photo } = await parseDish(req.body);
  const id = await withTransaction(async (db) => {
    const photoId = await resolvePhoto(photo, null, db);
    const dishId = await insertDish(db, { ...fields, photoId: photoId ?? null });
    if (options) await setOptions(db, dishId, options);
    return dishId;
  });
  res.status(201).json({ message: "Dish created", dish: await findDish(id) });
}

export async function editDish(req, res) {
  const dish = await loadDish(req);
  const { fields, options, photo } = await parseDish(req.body, dish);
  await withTransaction(async (db) => {
    const photoId = await resolvePhoto(photo, dish.photoId, db);
    await updateDish(db, dish.id, { ...fields, ...(photoId !== undefined ? { photoId } : {}) });
    if (options) await setOptions(db, dish.id, options);
  });
  res.json({ message: "Dish saved", dish: await findDish(dish.id) });
}

export async function activateDish(req, res) {
  const dish = await loadDish(req);
  await setDishActive(dish.id, true);
  res.json({ message: `${dish.name} is on the menu again`, dish: await findDish(dish.id) });
}

export async function deactivateDish(req, res) {
  const dish = await loadDish(req);
  await setDishActive(dish.id, false);
  res.json({ message: `${dish.name} is off the menu in every branch`, dish: await findDish(dish.id) });
}

// orders keep their lines: the dish's name and price were copied onto them
export async function deleteDish(req, res) {
  const dish = await loadDish(req);
  await softDeleteDish(dish.id);
  res.json({ message: "Dish deleted" });
}

export async function restoreDeletedDish(req, res) {
  const dish = await loadDish(req, { deleted: true });
  await restoreDish(dish.id);
  res.json({ message: "Dish restored (off the menu)", dish: await findDish(dish.id) });
}

// ── A branch's menu ────────────────────────────────────

/** Head office works every branch's menu; staff with manage_availability only their own. */
async function loadBranchFor(req) {
  const branch = await findBranch(parseId(req.params.branchId, "branch id"));
  if (!branch) throw new HttpError(404, "Branch not found");
  if (!req.user.permissions.includes(P.MANAGE_MENU) && req.user.branchId !== branch.id) throw new HttpError(403, "You can only change your own branch's menu");
  return branch;
}

// GET /admin/menu/branches/:branchId — every dish, with whether the branch serves it, sold out, its price
export async function getBranchMenu(req, res) {
  const branch = await loadBranchFor(req);
  res.json({ branch: { id: branch.id, name: branch.name }, dishes: await branchDishSettings(branch.id) });
}

// PUT /admin/menu/branches/:branchId/dishes/:dishId { soldOut?, isListed?, price? }
// Staff change only soldOut; head office also whether the branch serves it and its price (null: the dish's price).
export async function setBranchDishSettings(req, res) {
  const branch = await loadBranchFor(req);
  const dish = await findDish(parseId(req.params.dishId, "dish id"));
  if (!dish) throw new HttpError(404, "Dish not found");
  const headOffice = req.user.permissions.includes(P.MANAGE_MENU);
  if (!headOffice && (req.body.isListed !== undefined || req.body.price !== undefined)) {
    throw new HttpError(403, "Only head office changes what a branch serves and its prices");
  }
  const change = {
    soldOut: req.body.soldOut === undefined ? undefined : parseFlag(req.body.soldOut),
    isListed: req.body.isListed === undefined ? undefined : parseFlag(req.body.isListed),
    price: req.body.price === undefined ? undefined : req.body.price === null || req.body.price === "" ? null : parsePrice(req.body.price),
  };
  const next = await setBranchDish(branch.id, dish.id, change, req.user.id);
  const message =
    change.soldOut !== undefined
      ? `${dish.name} is ${next.soldOut ? "sold out" : "available again"} at ${branch.name}`
      : change.isListed !== undefined
        ? `${dish.name} is ${next.isListed ? "back on" : "off"} ${branch.name}'s menu`
        : `${dish.name} costs ${next.price ?? dish.price} RWF at ${branch.name}`;
  res.json({ message, dishes: await branchDishSettings(branch.id) });
}
