export type CustomerDraftProduct = {
  productId?: string;
  name: string;
  price?: number | null;
  currency?: string | null;
  shopUrl?: string | null;
};

export type CustomerDraftStatus = {
  id: string;
  status: string;
  products: CustomerDraftProduct[];
  analysisError?: string;
  error?: string;
  roomAnalysis?: unknown;
};

export type CustomerDraftRef = { id: string; token: string };

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function readError(response: Response): Promise<string> {
  const body = await response.json().catch(() => null) as { error?: string } | null;
  return body?.error || `Request failed (${response.status})`;
}

/** Body posted by the mobile customer redesign. */
export function buildMobileCustomerDraftRequest(input: {
  storageKey: string; sourceToken: string; roomType: string; changeCategories: string[]; productIds: string[];
}) {
  return {
    customerFlow: true as const,
    storageKey: input.storageKey,
    sourceToken: input.sourceToken,
    roomType: input.roomType,
    changeCategories: input.changeCategories,
    products: input.productIds.map(productId => ({ productId })),
  };
}

export async function startCustomerDraft(
  fetcher: FetchLike,
  base: string,
  input: { storageKey: string; sourceToken: string; roomType: string; changeCategories: string[]; productIds: string[] },
): Promise<CustomerDraftRef> {
  const response = await fetcher(`${base}/api/image-gen/drafts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(buildMobileCustomerDraftRequest(input)),
  });
  if (!response.ok) throw new Error(await readError(response));
  const body = await response.json() as { id: string; token: string };
  return { id: body.id, token: body.token };
}

export async function readCustomerDraft(fetcher: FetchLike, base: string, ref: CustomerDraftRef): Promise<CustomerDraftStatus> {
  const response = await fetcher(`${base}/api/image-gen/drafts/${encodeURIComponent(ref.id)}`, {
    headers: { "X-Draft-Token": ref.token },
  });
  if (!response.ok) throw new Error(await readError(response));
  return await response.json() as CustomerDraftStatus;
}

async function postDraft(fetcher: FetchLike, base: string, ref: CustomerDraftRef, action: string, headers: Record<string, string> = {}) {
  return fetcher(`${base}/api/image-gen/drafts/${encodeURIComponent(ref.id)}/${action}`, {
    method: "POST",
    headers: { "X-Draft-Token": ref.token, ...headers },
  });
}

/** Drive the same draft pipeline as the web customer flow. A 409 means the job is already running. */
export async function continueCustomerDraft(
  fetcher: FetchLike,
  base: string,
  ref: CustomerDraftRef,
  options: { pollMs?: number; maxWaitMs?: number; onStatus?: (status: CustomerDraftStatus) => void } = {},
): Promise<CustomerDraftStatus> {
  const pollMs = options.pollMs ?? 2500;
  const deadline = Date.now() + (options.maxWaitMs ?? 10 * 60 * 1000);
  let analyzeStarted = false;
  let prepareStarted = false;
  let executeStarted = false;

  while (Date.now() < deadline) {
    const status = await readCustomerDraft(fetcher, base, ref);
    options.onStatus?.(status);
    if (status.status === "draft-review-required") return status;
    if (status.status === "stopped" || status.status === "interrupted") {
      throw new Error(status.error || "We couldn't finish this redesign.");
    }
    if (status.status === "analysis-failed" && analyzeStarted) {
      throw new Error(status.analysisError || "We couldn't finish this redesign.");
    }
    if ((status.status === "analysis-required" || status.status === "analysis-failed") && !analyzeStarted) {
      analyzeStarted = true;
      const response = await postDraft(fetcher, base, ref, "analyze");
      if (!response.ok && response.status !== 409) throw new Error(await readError(response));
    } else if (status.status === "layout-review" && status.roomAnalysis && !prepareStarted) {
      prepareStarted = true;
      const response = await postDraft(fetcher, base, ref, "prepare", { "X-Customer-Auto-Flow": "1" });
      if (!response.ok && response.status !== 409) throw new Error(await readError(response));
    } else if (status.status === "prepared" && !executeStarted) {
      executeStarted = true;
      const response = await postDraft(fetcher, base, ref, "execute", { "X-Draft-Intent": "single-attempt-no-grading" });
      if (!response.ok && response.status !== 409 && response.status !== 202) throw new Error(await readError(response));
    }
    await pause(pollMs);
  }
  throw new Error("This redesign is taking longer than expected. Tap Try again to keep waiting on the same room.");
}
