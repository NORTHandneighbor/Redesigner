import { Router, type IRouter, type Request, type Response } from "express";

const router: IRouter = Router();

/**
 * Curated furniture catalog — hardcoded for now.
 * Each item has a real hosted image URL and a direct shopping link.
 */
const CATALOG_ITEMS = [
  {
    id: "cat-1",
    name: "Linen Swivel Chair",
    category: "chair",
    price: 899,
    imageUrl:
      "https://images.unsplash.com/photo-1567538096630-e0c55bd6374c?w=400&q=80",
    shopUrl:
      "https://www.westelm.com/products/linen-slope-arm-swivel-chair-h3625/",
  },
  {
    id: "cat-2",
    name: "Natural Oak Coffee Table",
    category: "table",
    price: 649,
    imageUrl:
      "https://images.unsplash.com/photo-1532372320978-9b4d6fa2b891?w=400&q=80",
    shopUrl:
      "https://www.potterybarn.com/products/benchwright-coffee-table/",
  },
  {
    id: "cat-3",
    name: "Rattan Floor Lamp",
    category: "lamp",
    price: 289,
    imageUrl:
      "https://images.unsplash.com/photo-1507473885765-e6ed057f782c?w=400&q=80",
    shopUrl:
      "https://www.cb2.com/terracina-rattan-floor-lamp/s450033",
  },
  {
    id: "cat-4",
    name: "Vintage Moroccan Rug",
    category: "rug",
    price: 479,
    imageUrl:
      "https://images.unsplash.com/photo-1600166898405-da9535204843?w=400&q=80",
    shopUrl:
      "https://www.rugsusa.com/rugsusa/rugs/heritage-flatweave-moroccan-rug/",
  },
  {
    id: "cat-5",
    name: "Boucle Accent Sofa",
    category: "sofa",
    price: 1299,
    imageUrl:
      "https://images.unsplash.com/photo-1555041469-a586c61ea9bc?w=400&q=80",
    shopUrl:
      "https://www.article.com/product/15512/napa-white-sofa",
  },
  {
    id: "cat-6",
    name: "Walnut Dining Chair",
    category: "chair",
    price: 425,
    imageUrl:
      "https://images.unsplash.com/photo-1503602642458-232111445657?w=400&q=80",
    shopUrl:
      "https://www.westelm.com/products/mid-century-upholstered-dining-chair/",
  },
  {
    id: "cat-7",
    name: "Marble Bistro Side Table",
    category: "table",
    price: 379,
    imageUrl:
      "https://images.unsplash.com/photo-1619854818583-abcc47f3fd46?w=400&q=80",
    shopUrl:
      "https://www.cb2.com/white-marble-terrace-side-table/s383007",
  },
  {
    id: "cat-8",
    name: "Arc Brass Floor Lamp",
    category: "lamp",
    price: 549,
    imageUrl:
      "https://images.unsplash.com/photo-1540932239986-30128078f3c5?w=400&q=80",
    shopUrl:
      "https://www.westelm.com/products/arc-floor-lamp/h1849/",
  },
  {
    id: "cat-9",
    name: "Jute Natural Fiber Rug",
    category: "rug",
    price: 249,
    imageUrl:
      "https://images.unsplash.com/photo-1560185007-5f0bb1866cab?w=400&q=80",
    shopUrl:
      "https://www.worldmarket.com/category/furniture/rugs/natural-fiber-rugs.do",
  },
  {
    id: "cat-10",
    name: "Modular Sectional Sofa",
    category: "sofa",
    price: 2199,
    imageUrl:
      "https://images.unsplash.com/photo-1493663284031-b7e3aefcae8e?w=400&q=80",
    shopUrl:
      "https://www.article.com/product/7461/timber-charcoal-left-sectional",
  },
];

/**
 * GET /catalog
 * Returns the curated furniture catalog.
 */
router.get("/catalog", (_req: Request, res: Response) => {
  res.status(200).json(CATALOG_ITEMS);
});

export default router;
