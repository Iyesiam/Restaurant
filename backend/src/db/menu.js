import { pool, pagedQuery } from "./pool.js";
import { photoUrl } from "../services/uploads.js";

// The menu, shared by every branch: categories, dishes and each dish's
// option groups. A branch can leave a dish off its menu, mark it sold out
// for the day, or charge its own price (branch_dishes).

/** The pictures the app can show on a category's tile (the frontend maps each to an icon). */
export const CATEGORY_ICONS = ["plate", "burger", "pizza", "chicken", "fish", "salad", "soup", "rice", "sandwich", "coffee", "drink", "juice", "beer", "wine", "dessert", "cake", "icecream", "breakfast", "kids", "grill"];

// ── Categories ─────────────────────────────────────────

const CATEGORY_SELECT = `SELECT c.id, c.name, c.icon, c.sort_order AS sortOrder, c.is_active AS isActive,
  c.created_at AS createdAt, c.deleted_at AS deletedAt,
  (SELECT COUNT(*) FROM dishes d WHERE d.category_id = c.id AND d.deleted_at IS NULL) AS dishCount
  FROM menu_categories c`;
const toCategory = (row) => (row ? { ...row, isActive: !!row.isActive, dishCount: Number(row.dishCount) } : null);

export async function listCategories({ deleted = false } = {}) {
  const [rows] = await pool.query(`${CATEGORY_SELECT} WHERE c.deleted_at IS ${deleted ? "NOT " : ""}NULL ORDER BY c.sort_order, c.name`);
  return rows.map(toCategory);
}
export async function findCategory(id, { includeDeleted = false } = {}) {
  const [rows] = await pool.execute(`${CATEGORY_SELECT} WHERE c.id = ? ${includeDeleted ? "" : "AND c.deleted_at IS NULL"}`, [id]);
  return toCategory(rows[0]);
}
export async function findCategoryByName(name) {
  const [rows] = await pool.execute("SELECT id, deleted_at AS deletedAt FROM menu_categories WHERE name = ?", [name]);
  return rows[0] ?? null;
}
export async function insertCategory({ name, icon, sortOrder }) {
  const [r] = await pool.execute("INSERT INTO menu_categories (name, icon, sort_order) VALUES (?, ?, ?)", [name, icon, sortOrder]);
  return r.insertId;
}
export const updateCategory = (id, { name, icon, sortOrder }) => pool.execute("UPDATE menu_categories SET name = ?, icon = ?, sort_order = ? WHERE id = ?", [name, icon, sortOrder, id]);
export const setCategoryActive = (id, on) => pool.execute("UPDATE menu_categories SET is_active = ? WHERE id = ?", [on ? 1 : 0, id]);
export const softDeleteCategory = (id) => pool.execute("UPDATE menu_categories SET deleted_at = UTC_TIMESTAMP(), is_active = 0 WHERE id = ?", [id]);
export const restoreCategory = (id) => pool.execute("UPDATE menu_categories SET deleted_at = NULL, is_active = 0 WHERE id = ?", [id]);

// ── Dishes ─────────────────────────────────────────────

const DISH_SELECT = `SELECT d.id, d.category_id AS categoryId, c.name AS categoryName, d.name, d.description, d.price,
  d.photo_id AS photoId, ph.public_key AS photoKey, d.calories, d.serves, d.is_vegetarian AS isVegetarian, d.is_spicy AS isSpicy,
  d.is_featured AS isFeatured, d.sort_order AS sortOrder, d.is_active AS isActive, d.created_at AS createdAt, d.updated_at AS updatedAt, d.deleted_at AS deletedAt,
  (SELECT COUNT(*) FROM order_items oi WHERE oi.dish_id = d.id) AS timesOrdered`;
const DISH_FROM = "FROM dishes d INNER JOIN menu_categories c ON c.id = d.category_id LEFT JOIN uploads ph ON ph.id = d.photo_id";
const toDish = (row) =>
  row
    ? {
        ...row,
        isVegetarian: !!row.isVegetarian,
        isSpicy: !!row.isSpicy,
        isFeatured: !!row.isFeatured,
        isActive: !!row.isActive,
        photoUrl: photoUrl(row.photoKey),
        timesOrdered: Number(row.timesOrdered),
      }
    : null;

/** Option groups with their choices, by dish id: Map(id → [{ id, name, minChoices, maxChoices, choices: [...] }]). */
export async function optionsOf(dishIds, db = pool) {
  const map = new Map(dishIds.map((id) => [id, []]));
  if (!dishIds.length) return map;
  const [groups] = await db.query(
    "SELECT id, dish_id AS dishId, name, min_choices AS minChoices, max_choices AS maxChoices FROM dish_option_groups WHERE dish_id IN (?) ORDER BY sort_order, id",
    [dishIds],
  );
  const [choices] = groups.length
    ? await db.query("SELECT id, group_id AS groupId, name, price_delta AS priceDelta FROM dish_option_choices WHERE group_id IN (?) ORDER BY sort_order, id", [groups.map((g) => g.id)])
    : [[]];
  for (const { dishId, ...g } of groups) map.get(dishId).push({ ...g, choices: choices.filter((c) => c.groupId === g.id).map(({ groupId, ...c }) => c) });
  return map;
}

const DISH_SORT = { name: "d.name", price: "d.price", order: "c.sort_order, d.sort_order, d.name", createdAt: "d.created_at", timesOrdered: "timesOrdered" };

export async function listDishes({ search, categoryId, active, deleted = false, sort = "order", order = "asc", page = 1, limit = 50 }) {
  const where = [deleted ? "d.deleted_at IS NOT NULL" : "d.deleted_at IS NULL"];
  const params = [];
  if (categoryId) {
    where.push("d.category_id = ?");
    params.push(categoryId);
  }
  if (active !== undefined) {
    where.push("d.is_active = ?");
    params.push(active ? 1 : 0);
  }
  if (search) {
    where.push("(d.name LIKE ? OR d.description LIKE ?)");
    params.push(`%${search}%`, `%${search}%`);
  }
  const direction = order === "desc" ? "DESC" : "ASC";
  const orderSql = `${(DISH_SORT[sort] ?? DISH_SORT.order).split(", ").map((c) => `${c} ${direction}`).join(", ")}, d.id ASC`;
  const result = await pagedQuery({ select: DISH_SELECT, from: DISH_FROM, where, params, orderSql, page, limit });
  return { dishes: result.rows.map(toDish), total: result.total, page, limit, pages: result.pages };
}

export async function findDish(id, { includeDeleted = false } = {}, db = pool) {
  const [rows] = await db.execute(`${DISH_SELECT} ${DISH_FROM} WHERE d.id = ? ${includeDeleted ? "" : "AND d.deleted_at IS NULL"}`, [id]);
  const dish = toDish(rows[0]);
  return dish ? { ...dish, optionGroups: (await optionsOf([dish.id], db)).get(dish.id) } : null;
}
export async function findDishByName(name) {
  const [rows] = await pool.execute("SELECT id, deleted_at AS deletedAt FROM dishes WHERE name = ?", [name]);
  return rows[0] ?? null;
}

const DISH_COLUMNS = {
  categoryId: "category_id",
  name: "name",
  description: "description",
  price: "price",
  photoId: "photo_id",
  calories: "calories",
  serves: "serves",
  isVegetarian: "is_vegetarian",
  isSpicy: "is_spicy",
  isFeatured: "is_featured",
  sortOrder: "sort_order",
};
const v = (x) => (typeof x === "boolean" ? (x ? 1 : 0) : x);

export async function insertDish(db, fields) {
  const keys = Object.keys(DISH_COLUMNS).filter((k) => fields[k] !== undefined);
  const [r] = await db.execute(`INSERT INTO dishes (${keys.map((k) => DISH_COLUMNS[k]).join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`, keys.map((k) => v(fields[k])));
  return r.insertId;
}
export async function updateDish(db, id, fields) {
  const keys = Object.keys(DISH_COLUMNS).filter((k) => fields[k] !== undefined);
  await db.execute(`UPDATE dishes SET ${keys.map((k) => `${DISH_COLUMNS[k]} = ?`).join(", ")} WHERE id = ?`, [...keys.map((k) => v(fields[k])), id]);
}

/** Replaces a dish's option groups and choices. */
export async function setOptions(db, dishId, groups) {
  await db.execute("DELETE FROM dish_option_groups WHERE dish_id = ?", [dishId]);
  for (const [gi, g] of groups.entries()) {
    const [r] = await db.execute("INSERT INTO dish_option_groups (dish_id, name, min_choices, max_choices, sort_order) VALUES (?, ?, ?, ?, ?)", [dishId, g.name, g.minChoices, g.maxChoices, gi]);
    for (const [ci, c] of g.choices.entries()) {
      await db.execute("INSERT INTO dish_option_choices (group_id, name, price_delta, sort_order) VALUES (?, ?, ?, ?)", [r.insertId, c.name, c.priceDelta, ci]);
    }
  }
}

export const setDishActive = (id, on) => pool.execute("UPDATE dishes SET is_active = ? WHERE id = ?", [on ? 1 : 0, id]);
export const softDeleteDish = (id) => pool.execute("UPDATE dishes SET deleted_at = UTC_TIMESTAMP(), is_active = 0, is_featured = 0 WHERE id = ?", [id]);
export const restoreDish = (id) => pool.execute("UPDATE dishes SET deleted_at = NULL, is_active = 0 WHERE id = ?", [id]);

// ── A branch's menu ────────────────────────────────────

/**
 * What a branch serves, as customers see it: the active categories with
 * their active dishes that the branch lists, each at the branch's price,
 * with whether it is sold out today and its options. Empty categories are left out.
 */
export async function branchMenu(branchId) {
  const [rows] = await pool.execute(
    `${DISH_SELECT} ${DISH_FROM} LEFT JOIN branch_dishes bd ON bd.dish_id = d.id AND bd.branch_id = ?
     WHERE d.deleted_at IS NULL AND d.is_active = 1 AND c.deleted_at IS NULL AND c.is_active = 1 AND COALESCE(bd.is_listed, 1) = 1
     ORDER BY c.sort_order, c.name, d.is_featured DESC, d.sort_order, d.name`,
    [branchId],
  );
  const [overrides] = await pool.execute("SELECT dish_id AS dishId, sold_out AS soldOut, price FROM branch_dishes WHERE branch_id = ?", [branchId]);
  const byDish = new Map(overrides.map((o) => [o.dishId, o]));
  const dishes = rows.map(toDish);
  const options = await optionsOf(dishes.map((d) => d.id));
  const categories = [];
  for (const d of dishes) {
    const o = byDish.get(d.id);
    let category = categories.find((c) => c.id === d.categoryId);
    if (!category) {
      category = { id: d.categoryId, name: d.categoryName, icon: null, dishes: [] };
      categories.push(category);
    }
    category.dishes.push({
      id: d.id,
      name: d.name,
      description: d.description,
      price: o?.price ?? d.price,
      photoUrl: d.photoUrl,
      calories: d.calories,
      serves: d.serves,
      isVegetarian: d.isVegetarian,
      isSpicy: d.isSpicy,
      isFeatured: d.isFeatured,
      soldOut: !!o?.soldOut,
      optionGroups: options.get(d.id),
    });
  }
  // the categories' icons, in one query
  if (categories.length) {
    const [icons] = await pool.query("SELECT id, icon FROM menu_categories WHERE id IN (?)", [categories.map((c) => c.id)]);
    for (const c of categories) c.icon = icons.find((i) => i.id === c.id)?.icon ?? "plate";
  }
  return categories;
}

/** Every dish with what this branch does with it, for the branch's menu page (staff). */
export async function branchDishSettings(branchId) {
  const [rows] = await pool.execute(
    `SELECT d.id, d.name, c.name AS categoryName, d.price AS basePrice, ph.public_key AS photoKey, d.is_active AS isActive,
            COALESCE(bd.is_listed, 1) AS isListed, COALESCE(bd.sold_out, 0) AS soldOut, bd.price AS branchPrice, bd.updated_at AS updatedAt
     FROM dishes d INNER JOIN menu_categories c ON c.id = d.category_id LEFT JOIN uploads ph ON ph.id = d.photo_id
     LEFT JOIN branch_dishes bd ON bd.dish_id = d.id AND bd.branch_id = ?
     WHERE d.deleted_at IS NULL AND c.deleted_at IS NULL ORDER BY c.sort_order, c.name, d.sort_order, d.name`,
    [branchId],
  );
  return rows.map(({ photoKey, ...r }) => ({ ...r, photoUrl: photoUrl(photoKey), isActive: !!r.isActive, isListed: !!r.isListed, soldOut: !!r.soldOut }));
}

/** Changes what a branch does with a dish; the fields left out keep their value. */
export async function setBranchDish(branchId, dishId, { isListed, soldOut, price }, userId) {
  const [[row]] = await pool.execute("SELECT is_listed AS isListed, sold_out AS soldOut, price FROM branch_dishes WHERE branch_id = ? AND dish_id = ?", [branchId, dishId]);
  const next = {
    isListed: isListed ?? (row ? !!row.isListed : true),
    soldOut: soldOut ?? (row ? !!row.soldOut : false),
    price: price === undefined ? (row?.price ?? null) : price,
  };
  await pool.execute(
    `INSERT INTO branch_dishes (branch_id, dish_id, is_listed, sold_out, price, updated_by) VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE is_listed = VALUES(is_listed), sold_out = VALUES(sold_out), price = VALUES(price), updated_by = VALUES(updated_by)`,
    [branchId, dishId, next.isListed ? 1 : 0, next.soldOut ? 1 : 0, next.price, userId],
  );
  return next;
}

/**
 * For the landing page: the dishes to show off, popular ones first, then the
 * most ordered in the last 30 days. Only dishes on sale somewhere now: active,
 * in an active category, listed and not sold out at an active branch. Each
 * comes with its lowest price and the branches (slugs) that serve it.
 */
export async function popularDishes(limit = 10) {
  const [rows] = await pool.query(
    `SELECT d.id, d.name, d.description, c.icon AS categoryIcon, ph.public_key AS photoKey, d.calories, d.serves,
            d.is_vegetarian AS isVegetarian, d.is_spicy AS isSpicy, d.is_featured AS isFeatured,
            MIN(COALESCE(bd.price, d.price)) AS price,
            GROUP_CONCAT(DISTINCT b.slug ORDER BY b.name SEPARATOR ',') AS branchSlugs,
            (SELECT COALESCE(SUM(oi.quantity), 0) FROM order_items oi INNER JOIN orders o ON o.id = oi.order_id
              WHERE oi.dish_id = d.id AND o.status = 'completed' AND o.created_at >= NOW() - INTERVAL 30 DAY) AS sold
     FROM dishes d
     INNER JOIN menu_categories c ON c.id = d.category_id
     LEFT JOIN uploads ph ON ph.id = d.photo_id
     INNER JOIN branches b ON b.is_active = 1 AND b.deleted_at IS NULL
     LEFT JOIN branch_dishes bd ON bd.dish_id = d.id AND bd.branch_id = b.id
     WHERE d.deleted_at IS NULL AND d.is_active = 1 AND c.deleted_at IS NULL AND c.is_active = 1
       AND COALESCE(bd.is_listed, 1) = 1 AND COALESCE(bd.sold_out, 0) = 0
     GROUP BY d.id, d.name, d.description, c.icon, ph.public_key, d.calories, d.serves, d.is_vegetarian, d.is_spicy, d.is_featured, d.sort_order
     ORDER BY d.is_featured DESC, sold DESC, (ph.public_key IS NULL), d.sort_order, d.name
     LIMIT ?`,
    [limit],
  );
  return rows.map(({ photoKey, branchSlugs, sold, ...d }) => ({
    ...d,
    price: Number(d.price),
    photoUrl: photoUrl(photoKey),
    isVegetarian: !!d.isVegetarian,
    isSpicy: !!d.isSpicy,
    isFeatured: !!d.isFeatured,
    sold: Number(sold),
    branchSlugs: branchSlugs ? branchSlugs.split(",") : [],
  }));
}
