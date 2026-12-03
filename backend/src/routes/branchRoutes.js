import express from "express";
import * as branches from "../controllers/branchesController.js";
import { authenticate, requireAnyPermission, requirePermission } from "../middleware/authMiddleware.js";
import { P } from "../config/permissions.js";
import { asyncHandler } from "../utils/http.js";

// Mounted at /admin/branches. Head office keeps the branches and their
// tables; staff read them and pause orders at their own branch.
const router = express.Router();
router.use(authenticate);

const read = requireAnyPermission(P.MANAGE_BRANCHES, P.MANAGE_MENU, P.WORK_ORDERS, P.MANAGE_ORDERS);
const manage = requirePermission(P.MANAGE_BRANCHES);

router.get("/", read, asyncHandler(branches.getBranches));
router.get("/:id", read, asyncHandler(branches.getBranch));
router.post("/", manage, asyncHandler(branches.createBranch));
router.put("/:id", manage, asyncHandler(branches.editBranch));
router.put("/:id/activate", manage, asyncHandler(branches.activateBranch));
router.put("/:id/deactivate", manage, asyncHandler(branches.deactivateBranch));
router.put("/:id/restore", manage, asyncHandler(branches.restoreDeletedBranch));
router.delete("/:id", manage, asyncHandler(branches.deleteBranch));
router.put("/:id/pause", requireAnyPermission(P.WORK_ORDERS, P.MANAGE_ORDERS, P.MANAGE_BRANCHES), asyncHandler(branches.pauseOrders));
router.post("/:id/tables", manage, asyncHandler(branches.addTables));
router.put("/:id/tables/:tableId", manage, asyncHandler(branches.editTable));
router.put("/:id/tables/:tableId/new-qr", manage, asyncHandler(branches.newTableQr));
router.delete("/:id/tables/:tableId", manage, asyncHandler(branches.removeTable));

export default router;
