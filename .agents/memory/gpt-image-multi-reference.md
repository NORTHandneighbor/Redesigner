---
name: GPT Image 2 multi-reference room rendering
description: Why Atelier renders the original room and a bounded hero-product reference set in one GPT Image 2 request
---

Room redesigns use one GPT Image 2 request with the original room as Image 1 and up to seven hero-product references after it. Every reference must be numbered and tied to its exact catalog identity and validated placement.

**Why:** The product decision replaced the prior single-reference chain. A cohesive one-pass render avoids accumulated drift and lighting inconsistencies from repeated edits while keeping the original room authoritative.

**How to apply:** Keep the product-reference cap at seven. Architecture retries restart from the original room with the same reference set and placement contract. Quality-only retries may edit the completed render without references. Products beyond the cap remain description-led; placeholders stay explicitly non-shoppable.