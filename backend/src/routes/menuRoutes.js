import express from "express";
import * as menu from "../controllers/menuController.js";
import { authenticate, requireAnyPermission, requirePermission } from "../middleware/authMiddleware.js";
import { P } from "../config/permissions.js";
import { asyncHandler } from "../utils/http.js";

// Mounted at /admin/menu. Head office keeps the categories and dishes and
// each branch's menu; branch staff mark their branch's dishes sold out.
const router = express.Router();
router.use(authenticate);

const manage = requirePermission(P.MANAGE_MENU);
const read = requireAnyPermission(P.MANAGE_MENU, P.MANAGE_AVAILABILITY, P.WORK_ORDERS, P.MANAGE_ORDERS);

router.get("/categories", read, asyncHandler(menu.getCategories));
router.post("/categories", manage, asyncHandler(menu.createCategory));
router.put("/categories/:id", manage, asyncHandler(menu.editCategory));
router.put("/categories/:id/activate", manage, asyncHandler(menu.activateCategory));
router.put("/categories/:id/deactivate", manage, asyncHandler(menu.deactivateCategory));
router.put("/categories/:id/restore", manage, asyncHandler(menu.restoreDeletedCategory));
router.delete("/categories/:id", manage, asyncHandler(menu.deleteCategory));

router.get("/dishes", read, asyncHandler(menu.getDishes));
router.get("/dishes/:id", read, asyncHandler(menu.getDish));
router.post("/dishes", manage, asyncHandler(menu.createDish));
router.put("/dishes/:id", manage, asyncHandler(menu.editDish));
router.put("/dishes/:id/activate", manage, asyncHandler(menu.activateDish));
router.put("/dishes/:id/deactivate", manage, asyncHandler(menu.deactivateDish));
router.put("/dishes/:id/restore", manage, asyncHandler(menu.restoreDeletedDish));
router.delete("/dishes/:id", manage, asyncHandler(menu.deleteDish));

const branchMenu = requireAnyPermission(P.MANAGE_MENU, P.MANAGE_AVAILABILITY);
router.get("/branches/:branchId", branchMenu, asyncHandler(menu.getBranchMenu));
router.put("/branches/:branchId/dishes/:dishId", branchMenu, asyncHandler(menu.setBranchDishSettings));

export default router;
