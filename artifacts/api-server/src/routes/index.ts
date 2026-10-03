import { Router, type IRouter } from "express";
import healthRouter from "./health";
import freshPlanningDiagnosticsRouter from "./freshPlanningDiagnostics";
import authRouter from "./auth";
import passwordResetRouter from "./passwordReset";
import storageRouter from "./storage";
import homeImagesRouter from "./homeImages";
import homeImageVariantsRouter from "./homeImageVariants";
import profilePhotoRouter from "./profilePhoto";
import catalogRouter from "./catalog";
import imageGenRouter from "./imageGen";
import fitCheckRouter from "./fitCheck";
import designDirectorV2Router from "./designDirectorV2";
import appDraftsRouter from "../lib/appDraftDependencies";
import customerFindsRouter from "./customerFinds";

const router: IRouter = Router();

router.use(healthRouter);
router.use(freshPlanningDiagnosticsRouter);
router.use(appDraftsRouter);
router.use(customerFindsRouter);
router.use(authRouter);
router.use(passwordResetRouter);
router.use(storageRouter);
router.use(homeImagesRouter);
router.use(homeImageVariantsRouter);
router.use(profilePhotoRouter);
router.use(catalogRouter);
router.use(imageGenRouter);
router.use(fitCheckRouter);
router.use(designDirectorV2Router);

export default router;
