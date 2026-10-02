import sourceUrl from '@assets/authorized-draft-render-20261002/original-room.png';
import draftUrl from '@assets/authorized-draft-render-20261002/draft.png';
import sofaUrl from '@assets/authorized-draft-render-20261002/product-2.png';
import tableUrl from '@assets/authorized-draft-render-20261002/product-3.png';
import rugUrl from '@assets/authorized-draft-render-20261002/product-4.png';
import exactRequestUrl from '@assets/authorized-draft-render-20261002/outbound-request-body.json?url';
import receiptUrl from '@assets/authorized-draft-render-20261002/completion-receipt.json?url';

export const draftReviewEvidence: {
  title: string; description: string; sourceUrl: string; draftUrl: string;
  exactRequestUrl: string | null; receiptUrl: string | null;
  products: Array<{ name: string; url: string }>;
} = {
  title: 'Draft—review required',
  description: 'One render using the accepted saved plan. No new planning, live grading, correction, retry, or approval. This draft is unapproved.',
  sourceUrl, draftUrl, exactRequestUrl, receiptUrl,
  products: [
    { name: "Macy's Radley Couch", url: sofaUrl },
    { name: 'Everett Long Wood Foyer Table', url: tableUrl },
    { name: 'Selected vintage-pattern washable rug', url: rugUrl },
  ],
};