import { describe, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, restyleJobsTable } from "@workspace/db";
import { compileV2RendererInput } from "./designDirectorRendererV2.js";

describe("temporary latest renderer reproduction", () => {
  it("prints the exact deterministic renderer result", async () => {
    const [job] = await db.select().from(restyleJobsTable)
      .where(eq(restyleJobsTable.id, "d1504840-62c1-440e-8fcd-aee308f7dffd"))
      .limit(1);
    if (!job?.designDirectorPlan) throw new Error("Latest failed V2 job has no persisted plan");
    try {
      const compilation = compileV2RendererInput({
        plan: job.designDirectorPlan,
        originalRoomImage: "https://example.com/latest-room.jpg",
        eligibleCatalogCandidates: [],
      });
      console.log("REPRODUCED_RENDERER_SUCCESS", JSON.stringify({
        wordCount: compilation.wordCount,
        prompt: compilation.prompt,
      }));
    } catch (error) {
      console.log("REPRODUCED_RENDERER_FAILURE", JSON.stringify({
        name: error instanceof Error ? error.name : typeof error,
        message: error instanceof Error ? error.message : String(error),
        wordCount: (error as { wordCount?: number }).wordCount,
        sections: (error as { sectionWordCounts?: Record<string, number> }).sectionWordCounts,
        prompt: (error as { draftPrompt?: string }).draftPrompt,
        stack: error instanceof Error ? error.stack : undefined,
      }));
    }
  });
});