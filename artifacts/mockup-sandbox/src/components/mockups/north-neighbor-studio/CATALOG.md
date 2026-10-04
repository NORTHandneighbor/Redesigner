# North + Neighbor mock product catalog

Edit **catalog.json in this folder**. It is the only product-data source for
this isolated studio preview, including its comparison screen. No production
catalog, database, affiliate account, or shopping integration is changed.

## Structure

- `schemaVersion`: keep `1`.
- `currency`: keep `USD`; existing budget formatting is USD.
- `products`: an editable array. Delete an object to remove a product. Copy an
  object, give it a unique `id`, and edit its fields to add a product.
- `id`: a stable, unique identifier. Keep it unchanged when updating a product.
- `name`, `category`, `whyItWorks`: nonempty text.
- `price`: a nonnegative number in dollars, or `null` for an unknown price.
- `dimensions`: `width`, `depth`, and `height` are positive numbers or `null`;
  `unit` is `in` or `cm`. Use depth for a rug's length. These are mock metadata,
  not verified fit evidence.
- `material`, `color`, `retailer`: text or `null` when unknown.
- `styleTags`, `roomTags`: arrays of text tags; empty arrays are allowed.
- `imageUrl`: a local `/__mockup/images/...` path, an image data URL, or an
  HTTP(S) image URL. Local illustrations are placeholders, not product photos.
- `productUrl`, `affiliateUrl`: HTTP(S) URLs or `null`. Metadata only: adding
  URLs does not enable checkout, affiliate tracking, or live shopping.

## Recommendation behavior

The first product in each category is its initial recommendation. Further
products in that same category are Swap options, in file order. Use identical
category text for products that should swap with each other. Reorder entries to
change the initial recommendation; there is no separate ID list to maintain.
Removing a category removes its recommendation. An empty array shows an empty
recommendation list without bringing back hard-coded products.

The existing budget math, Keep/Swap/View controls, customer intent, style
interpretation and plan-first navigation are unchanged. Style and room tags
are available metadata, not new filters or a replacement ranking algorithm.
Saving the JSON updates recommendations in the open preview; refreshing also
loads it. Invalid fields or duplicate IDs produce an explicit catalog error.

Only the existing ten mock products (five initial picks plus five swaps) have
been migrated. Unknown dimensions and retailer/shopping links stay `null`.
Several alternate illustrations intentionally reuse the original mock art.