-- Idempotent seed of the ten legacy curated catalog items.
INSERT INTO "catalog_items" ("name","shop_url","external_image_url","category","design_direction","price","width_in","depth_in","height_in","room_types")
SELECT v.name, v.shop_url, v.external_image_url, v.category, v.design_direction, v.price, v.width_in, v.depth_in, v.height_in, '[]'
FROM (VALUES
  ('Linen Swivel Chair','https://www.westelm.com/products/linen-slope-arm-swivel-chair-h3625/','https://images.unsplash.com/photo-1567538096630-e0c55bd6374c?w=400&q=80','chair','light-timeless',899::real,32::real,34::real,31::real),
  ('Natural Oak Coffee Table','https://www.potterybarn.com/products/benchwright-coffee-table/','https://images.unsplash.com/photo-1532372320978-9b4d6fa2b891?w=400&q=80','table','warm-collected',649,48,28,18),
  ('Rattan Floor Lamp','https://www.cb2.com/terracina-rattan-floor-lamp/s450033','https://images.unsplash.com/photo-1507473885765-e6ed057f782c?w=400&q=80','lamp','warm-collected',289,16,16,60),
  ('Vintage Moroccan Rug','https://www.rugsusa.com/rugsusa/rugs/heritage-flatweave-moroccan-rug/','https://images.unsplash.com/photo-1600166898405-da9535204843?w=400&q=80','rug','moody-cozy',479,96,120,NULL),
  ('Boucle Accent Sofa','https://www.article.com/product/15512/napa-white-sofa','https://images.unsplash.com/photo-1555041469-a586c61ea9bc?w=400&q=80','sofa','light-timeless',1299,84,36,32),
  ('Walnut Dining Chair','https://www.westelm.com/products/mid-century-upholstered-dining-chair/','https://images.unsplash.com/photo-1503602642458-232111445657?w=400&q=80','chair','warm-collected',425,20,22,33),
  ('Marble Bistro Side Table','https://www.cb2.com/white-marble-terrace-side-table/s383007','https://images.unsplash.com/photo-1619854818583-abcc47f3fd46?w=400&q=80','table','light-timeless',379,20,20,22),
  ('Arc Brass Floor Lamp','https://www.westelm.com/products/arc-floor-lamp/h1849/','https://images.unsplash.com/photo-1540932239986-30128078f3c5?w=400&q=80','lamp','moody-cozy',549,40,14,78),
  ('Jute Natural Fiber Rug','https://www.worldmarket.com/category/furniture/rugs/natural-fiber-rugs.do','https://images.unsplash.com/photo-1560185007-5f0bb1866cab?w=400&q=80','rug','light-timeless',249,96,120,NULL),
  ('Modular Sectional Sofa','https://www.article.com/product/7461/timber-charcoal-left-sectional','https://images.unsplash.com/photo-1493663284031-b7e3aefcae8e?w=400&q=80','sofa','moody-cozy',2199,110,68,33)
) AS v(name,shop_url,external_image_url,category,design_direction,price,width_in,depth_in,height_in)
WHERE NOT EXISTS (
  SELECT 1 FROM "catalog_items" c WHERE c."shop_url" = v.shop_url
);
