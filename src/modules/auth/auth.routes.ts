import { loginController, refreshController } from "./auth.controllers";
import { validateLogin, validateRefresh } from "./auth.middlewares";
import { Router } from "express";

const router = Router();

router.post("/login", validateLogin, loginController);
router.post("/refresh", validateRefresh, refreshController);

export default router;
