import { z } from "zod";

/** Body for PUT /home-images/:id/variant-order */
export const SetHomeImageVariantOrderBody = z.object({
  variantIds: z.array(z.string().uuid()),
});

export type SetHomeImageVariantOrderBodyType = z.infer<typeof SetHomeImageVariantOrderBody>;
