import express from "express";
import * as orders from "../controllers/ordersController.js";
import { authenticate, requireAnyPermission } from "../middleware/authMiddleware.js";
import { P } from "../config/permissions.js";
import { asyncHandler } from "../utils/http.js";

// Mounted at /admin/orders. Branch staff work their branch's orders; head
// office works every branch. The handlers narrow what each one sees and may do.
const router = express.Router();
router.use(authenticate);

const staff = requireAnyPermission(P.WORK_ORDERS, P.MANAGE_ORDERS);

router.get("/", staff, asyncHandler(orders.getOrders));
router.get("/summary", staff, asyncHandler(orders.getSummary));
router.get("/riders", staff, asyncHandler(orders.getRiders));
router.get("/:id", staff, asyncHandler(orders.getOrder));
router.put("/:id/status", staff, asyncHandler(orders.moveOrder));
router.put("/:id/payment", staff, asyncHandler(orders.markPayment));
router.put("/:id/rider", staff, asyncHandler(orders.assignRider));
router.post("/:id/updates", staff, asyncHandler(orders.addNote));

export default router;
