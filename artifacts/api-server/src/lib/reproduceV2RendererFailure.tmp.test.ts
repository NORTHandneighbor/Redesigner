import { describe, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, restyleJobsTable } from "@workspace/db";
import { compileV2RendererInput } from "./designDirectorRendererV2.js";

describe("temporary persisted renderer reproduction", () => {
  it("prints the exact deterministic renderer failure", async () => {
    const [job] = await db.select().from(restyleJobsTable)
      .where(eq(restyleJobsTable.id, "07cad08f-6a6d-4de9-91fd-2f75a6fcbc06"))
      .limit(1);
    if (!job?.designDirectorPlan) throw new Error("failed job plan missing");
    try {
      const result = compileV2RendererInput({
        plan: job.designDirectorPlan as never,
        originalRoomImage: "data:image/png;base64,placeholder",
        eligibleCatalogCandidates: (job.products ?? []) as never,
      });
      console.info("REPRODUCED_RENDERER_SUCCESS", result.wordCount);
    } catch (error) {
      console.info("REPRODUCED_RENDERER_FAILURE", JSON.stringify({
        name: error instanceof Error ? error.name : typeof error,
        message: error instanceof Error ? error.message : String(error),
        wordCount: (error as { wordCount?: number }).wordCount,
        sections: (error as { sectionWordCounts?: unknown }).sectionWordCounts,
      }));
    }
  });
});