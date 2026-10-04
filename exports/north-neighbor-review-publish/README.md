# North + Neighbor — independent partner review

This is a ready-built, clickable mobile review, not the production application.
No dependencies, credentials, backend, database, or paid services are needed.

## Get the partner link

1. Open https://replit.com/import, select **ZIP**, and upload this archive.
2. Name the **new project** `North + Neighbor Partner Review`.
3. Run it to preview. Open **Publishing** in that new project and select
   **Static**, with **public** as the public directory.
4. Publish the new project. Its new public URL opens directly to the
   **Design my space** start screen. Send that URL to your partner.

**Do not publish or republish the original North + Neighbor project.**
If Static is unavailable in the imported project, the included Node static-file
server can be published there using `node server.mjs`. It has no API endpoints.

## Included review

- Current start screen, with working local entry and clear review identification.
- Original-room photo fixture, optional device photo selection, room details and measurements.
- Whole-space budget, help priorities, keep intent, and the 3–5-image style quiz.
- Current personalized plan, all five mock product recommendations and prices.
- Keep/View/Swap preference dialogs, local sofa alternative, budget summary and Why this works.
- Create room image shows a simulation notice only; Adjust preserves local inputs;
  Shop scrolls to recommendations rather than opening purchasing links.
- Login, Saved projects and the product-first entry show local-only notices.

Everything is held in browser memory. Reloading starts a new review.
Device photos never leave the browser. No project or account data is stored.
The browser's Content Security Policy blocks API requests and workers.
Only static images, scripts, styles and Google Fonts are loaded.

## Files

`public/` is the complete ready-built website.
`server.mjs` is an optional read-only preview/static-file server.
`source/` contains the independent editable React source. For changes, install
its manifest dependencies and run `npm run typecheck && npm run build` there.
Copy the resulting `source/dist/` contents into `public/` before republishing
this separate review project.