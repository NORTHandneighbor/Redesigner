import { Router, type IRouter } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import storageRouter from "./storage";
import homeImagesRouter from "./homeImages";
import homeImageVariantsRouter from "./homeImageVariants";
import profilePhotoRouter from "./profilePhoto";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(storageRouter);
router.use(homeImagesRouter);
router.use(homeImageVariantsRouter);
router.use(profilePhotoRouter);

export default router;
