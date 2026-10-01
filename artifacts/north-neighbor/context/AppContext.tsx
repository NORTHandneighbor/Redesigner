import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createHomeImageVariant, deleteHomeImageVariant, getHomeImageVariantOrder, listHomeImageVariants, renameHomeImageVariant, restyleHomeImage, setHomeImageVariantOrder } from '@workspace/api-client-react';
import type { CatalogReferenceWarning } from '@workspace/api-client-react';

export interface StyleOption {
  id: string;
  name: string;
  label: string;
}

/** Optional room measurements (feet) used to scale AI-generated furniture realistically. */
export interface RoomDimensions {
  widthFt?: number;
  lengthFt?: number;
  ceilingHeightFt?: number;
  doorWidthIn?: number;
  windowWidthIn?: number;
  closetOpeningWidthIn?: number;
}

export interface Design {
  id: string;
  name: string;
  imageKey: 'concept1' | 'concept2';
  isFavorite: boolean;
  /** Measurement provenance captured when this specific design was generated. */
  layoutProvenance?: 'estimated' | 'measured';
}

export interface ImageVariant {
  id: string;
  parentId: string;
  storageKey: string;
  kind: string;
  label: string | null;
  createdAt: string;
  /** Token authorizing shop-the-look analysis of this variant's generated image. */
  shopToken?: string | null;
  /** Human-review status ('pending' | 'approved' | 'rejected'). Missing = approved (legacy). */
  reviewStatus?: string | null;
  catalogWarnings?: CatalogReferenceWarning[];
  /** Whether this individual result was generated with room dimensions. */
  layoutProvenance?: 'estimated' | 'measured';
}

export interface Product {
  id: string;
  name: string;
  price: number | null;
  category: string;
  imageUrl: string | null;
  shopUrl: string;
  isFavorite: boolean;
}

export interface Project {
  id: string;
  name: string;
  roomImageUri: string | null;
  /** Storage key returned by the API (e.g. /objects/uploads/uuid). null for un-uploaded images. */
  roomStorageKey: string | null;
  /** DB id of the home_images record — needed to link variants. null for non-uploaded images. */
  roomImageId: string | null;
  /** Guest restyle capability retained so an estimated result can be refined. */
  roomSourceToken?: string | null;
  selectedStyle: StyleOption | null;
  designs: Design[];
  /** Variants saved for this project's room image, keyed by design id. */
  variants: Record<string, ImageVariant>;
  /** Ordered list of design IDs defining the display order of saved variants. */
  variantOrder?: string[];
  products: Product[];
  /** Optional room measurements entered by the user (feet). */
  roomDimensions?: RoomDimensions | null;
  /** Kind of room in the photo (living-room, kitchen, ...); absent on legacy projects. */
  roomType?: string | null;
  /** Lighting mood chosen when generating (light-timeless | warm-collected | moody-cozy); absent on legacy projects. */
  moodId?: string | null;
  createdAt: string;
}

export interface CurrentProject {
  /** Local device URI shown as an immediate preview. */
  roomImageUri: string | null;
  /** Persisted storage key used after reload. */
  roomStorageKey: string | null;
  /** DB id of the home_images record, available after a successful upload. */
  roomImageId: string | null;
  /** Guest flow: token from the public upload endpoint authorizing restyles of this key. */
  roomSourceToken: string | null;
  /** Kind of room in the photo (living-room, kitchen, ...) chosen after upload. */
  roomType: string | null;
  selectedStyle: StyleOption | null;
  /** Catalog items the user selected before restyling. */
  selectedCatalogItems: Product[] | null;
  /** Optional room measurements entered by the user (feet). */
  roomDimensions: RoomDimensions | null;
  /** Lighting mood id ('light-timeless' | 'warm-collected' | 'moody-cozy'). null = server default. */
  moodId: string | null;
}

interface AppContextValue {
  projects: Project[];
  currentProject: CurrentProject;
  userName: string;
  setUserName: (name: string) => void;
  /** uri — local device URI for preview; storageKey — server key; imageId — DB id */
  setCurrentRoomImage: (uri: string, storageKey: string | null, imageId: string | null, sourceToken?: string | null) => void;
  setCurrentStyle: (style: StyleOption) => void;
  /** Store the kind of room being redesigned (living-room, kitchen, ...). */
  setRoomType: (roomType: string | null) => void;
  /** Store optional room measurements (feet) for the current project. */
  setRoomDimensions: (dims: RoomDimensions | null) => void;
  /** Update and persist measurements for an existing project. */
  updateProjectRoomDimensions: (projectId: string, dims: RoomDimensions | null) => void;
  /** Store the chosen lighting mood for the current project (null = default). */
  setMoodId: (moodId: string | null) => void;
  /** Store catalog items selected by the user before restyling. */
  setSelectedCatalogItems: (items: { id: string; name: string; price?: number | null; category: string; imageUrl?: string | null; shopUrl: string }[]) => void;
  saveProject: (designs: Design[]) => Promise<string>;
  toggleFavoriteDesign: (projectId: string, designId: string) => void;
  toggleFavoriteProduct: (projectId: string, productId: string) => void;
  resetCurrentProject: () => void;
  /** Save a design as a variant of the project's room image. */
  saveVariant: (
    projectId: string,
    design: Design,
    label?: string
  ) => Promise<ImageVariant | null>;
  /**
   * Store an already-generated variant (returned from the API) into local project state
   * without making any additional API calls. Used when variants are auto-generated on
   * the designs screen so they are immediately visible.
   */
  addGeneratedVariant: (projectId: string, designId: string, variant: ImageVariant) => void;
  /** Add a refined concept without replacing the prior result. */
  addDesign: (projectId: string, design: Design) => void;
  /** Load variants from the API into a project (idempotent). */
  loadVariants: (projectId: string) => Promise<void>;
  /** Delete a saved variant by its design key, removing it from state and the server. */
  deleteVariant: (projectId: string, designId: string) => Promise<void>;
  /** Update an existing project's room image (after a swap/re-take). */
  updateProjectRoomImage: (
    projectId: string,
    uri: string,
    storageKey: string | null,
    imageId: string | null
  ) => void;
  /** Rename a saved variant by its variant id, persisting locally and on the server. */
  renameVariant: (projectId: string, variantId: string, newLabel: string) => Promise<void>;
  /** Persist a new display order for a project's saved variants (array of design IDs). */
  reorderVariants: (projectId: string, newOrderDesignIds: string[]) => void;
  favoriteDesigns: { project: Project; design: Design }[];
  favoriteProducts: { project: Project; product: Product }[];
}

const AppContext = createContext<AppContextValue | null>(null);

const STORAGE_KEY = '@nn_projects_v3';
const NAME_KEY = '@nn_username_v1';

const MOCK_PROJECTS: Project[] = [
  {
    id: 'demo-1',
    name: 'Living Room Refresh',
    roomImageUri: null,
    roomStorageKey: null,
    roomImageId: null,
    selectedStyle: { id: 'warm-minimal', name: 'warm-minimal', label: 'Warm Minimal' },
    designs: [
      { id: 'd1', name: 'Concept 1 — Warm Neutrals', imageKey: 'concept1', isFavorite: true },
      { id: 'd2', name: 'Concept 2 — Organic Warmth', imageKey: 'concept2', isFavorite: false },
    ],
    variants: {},
    products: [
      { id: 'p1', name: 'Linen Swivel Chair', price: 899, category: 'chair', imageUrl: 'https://images.unsplash.com/photo-1567538096630-e0c55bd6374c?w=400&q=80', shopUrl: 'https://www.westelm.com/products/linen-slope-arm-swivel-chair-h3625/', isFavorite: true },
      { id: 'p2', name: 'Natural Oak Coffee Table', price: 649, category: 'table', imageUrl: 'https://images.unsplash.com/photo-1532372320978-9b4d6fa2b891?w=400&q=80', shopUrl: 'https://www.potterybarn.com/products/benchwright-coffee-table/', isFavorite: false },
      { id: 'p3', name: 'Rattan Floor Lamp', price: 289, category: 'lamp', imageUrl: 'https://images.unsplash.com/photo-1507473885765-e6ed057f782c?w=400&q=80', shopUrl: 'https://www.cb2.com/terracina-rattan-floor-lamp/s450033', isFavorite: true },
      { id: 'p4', name: 'Vintage Moroccan Rug', price: 479, category: 'rug', imageUrl: 'https://images.unsplash.com/photo-1600166898405-da9535204843?w=400&q=80', shopUrl: 'https://www.rugsusa.com/rugsusa/rugs/heritage-flatweave-moroccan-rug/', isFavorite: false },
    ],
    createdAt: new Date(Date.now() - 86400000 * 3).toISOString(),
  },
];

export function catalogItemToProduct(item: {
  id: string;
  name: string;
  price?: number | null;
  category: string;
  imageUrl?: string | null;
  shopUrl: string;
}, opts?: { isFavorite?: boolean }): Product {
  return {
    id: item.id,
    name: item.name,
    price: item.price ?? null,
    category: item.category,
    imageUrl: item.imageUrl ?? null,
    shopUrl: item.shopUrl,
    isFavorite: opts?.isFavorite ?? false,
  };
}

function generateProducts(): Product[] {
  return [
    { id: 'cat-1', name: 'Linen Swivel Chair', price: 899, category: 'chair', imageUrl: 'https://images.unsplash.com/photo-1567538096630-e0c55bd6374c?w=400&q=80', shopUrl: 'https://www.westelm.com/products/linen-slope-arm-swivel-chair-h3625/', isFavorite: false },
    { id: 'cat-2', name: 'Natural Oak Coffee Table', price: 649, category: 'table', imageUrl: 'https://images.unsplash.com/photo-1532372320978-9b4d6fa2b891?w=400&q=80', shopUrl: 'https://www.potterybarn.com/products/benchwright-coffee-table/', isFavorite: false },
    { id: 'cat-3', name: 'Rattan Floor Lamp', price: 289, category: 'lamp', imageUrl: 'https://images.unsplash.com/photo-1507473885765-e6ed057f782c?w=400&q=80', shopUrl: 'https://www.cb2.com/terracina-rattan-floor-lamp/s450033', isFavorite: false },
    { id: 'cat-4', name: 'Vintage Moroccan Rug', price: 479, category: 'rug', imageUrl: 'https://images.unsplash.com/photo-1600166898405-da9535204843?w=400&q=80', shopUrl: 'https://www.rugsusa.com/rugsusa/rugs/heritage-flatweave-moroccan-rug/', isFavorite: false },
    { id: 'cat-5', name: 'Boucle Accent Sofa', price: 1299, category: 'sofa', imageUrl: 'https://images.unsplash.com/photo-1555041469-a586c61ea9bc?w=400&q=80', shopUrl: 'https://www.article.com/product/15512/napa-white-sofa', isFavorite: false },
  ];
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [projects, setProjects] = useState<Project[]>(MOCK_PROJECTS);
  const [userName, setUserNameState] = useState<string>('');
  const [currentProject, setCurrentProject] = useState<CurrentProject>({
    roomImageUri: null,
    roomStorageKey: null,
    roomImageId: null,
    roomSourceToken: null,
    roomType: null,
    selectedStyle: null,
    selectedCatalogItems: null,
    roomDimensions: null,
    moodId: null,
  });

  useEffect(() => {
    (async () => {
      try {
        const stored = await AsyncStorage.getItem(STORAGE_KEY);
        if (stored) {
          const parsed = JSON.parse(stored) as Project[];
          // Back-fill missing fields for stored projects migrated from older schema
          const patched = parsed.map(p => ({
            ...p,
            roomImageId: p.roomImageId ?? null,
            variants: p.variants ?? {},
          }));
          setProjects([...MOCK_PROJECTS, ...patched]);
        }
        const storedName = await AsyncStorage.getItem(NAME_KEY);
        if (storedName) setUserNameState(storedName);
      } catch {}
    })();
  }, []);

  const persistUserProjects = useCallback((updated: Project[]) => {
    const userProjects = updated.filter(p => p.id !== 'demo-1');
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(userProjects)).catch(() => {});
  }, []);

  const setUserName = useCallback(async (name: string) => {
    setUserNameState(name);
    await AsyncStorage.setItem(NAME_KEY, name);
  }, []);

  const setCurrentRoomImage = useCallback(
    (uri: string, storageKey: string | null, imageId: string | null, sourceToken: string | null = null) => {
      setCurrentProject(prev => ({
        ...prev,
        roomImageUri: uri,
        roomStorageKey: storageKey,
        roomImageId: imageId,
        roomSourceToken: sourceToken,
        roomType: null,
        selectedStyle: null,
        selectedCatalogItems: null,
        roomDimensions: null,
        moodId: null,
      }));
    },
    []
  );

  const setCurrentStyle = useCallback((style: StyleOption) => {
    setCurrentProject(prev => ({ ...prev, selectedStyle: style }));
  }, []);

  const setRoomType = useCallback((roomType: string | null) => {
    setCurrentProject(prev => ({ ...prev, roomType }));
  }, []);

  const setRoomDimensions = useCallback((dims: RoomDimensions | null) => {
    setCurrentProject(prev => ({ ...prev, roomDimensions: dims }));
  }, []);

  const updateProjectRoomDimensions = useCallback(
    (projectId: string, dims: RoomDimensions | null) => {
      setProjects(prev => {
        const updated = prev.map(p => (p.id === projectId ? { ...p, roomDimensions: dims } : p));
        persistUserProjects(updated);
        return updated;
      });
      // Keep the in-progress flow in sync too, in case this project was just created.
      setCurrentProject(prev => ({ ...prev, roomDimensions: dims }));
    },
    [persistUserProjects]
  );

  const setMoodId = useCallback((moodId: string | null) => {
    setCurrentProject(prev => ({ ...prev, moodId }));
  }, []);

  const setSelectedCatalogItems = useCallback(
    (items: { id: string; name: string; price?: number | null; category: string; imageUrl?: string | null; shopUrl: string }[]) => {
      const products = items.map(item => catalogItemToProduct(item));
      setCurrentProject(prev => ({ ...prev, selectedCatalogItems: products }));
    },
    []
  );

  const saveProject = useCallback(
    async (designs: Design[]): Promise<string> => {
      const id = Date.now().toString() + Math.random().toString(36).substr(2, 9);
      const newProject: Project = {
        id,
        name: currentProject.selectedStyle
          ? `${currentProject.selectedStyle.label} Design`
          : 'North + Neighbor Design',
        roomImageUri: currentProject.roomImageUri,
        roomStorageKey: currentProject.roomStorageKey,
        roomImageId: currentProject.roomImageId,
        roomSourceToken: currentProject.roomSourceToken,
        selectedStyle: currentProject.selectedStyle,
        designs,
        variants: {},
        products: currentProject.selectedCatalogItems?.length
          ? currentProject.selectedCatalogItems
          : generateProducts(),
        roomDimensions: currentProject.roomDimensions,
        roomType: currentProject.roomType,
        moodId: currentProject.moodId,
        createdAt: new Date().toISOString(),
      };
      setProjects(prev => {
        const updated = [newProject, ...prev];
        persistUserProjects(updated);
        return updated;
      });
      return id;
    },
    [currentProject, persistUserProjects]
  );

  const toggleFavoriteDesign = useCallback((projectId: string, designId: string) => {
    setProjects(prev =>
      prev.map(p =>
        p.id === projectId
          ? {
              ...p,
              designs: p.designs.map(d =>
                d.id === designId ? { ...d, isFavorite: !d.isFavorite } : d
              ),
            }
          : p
      )
    );
  }, []);

  const toggleFavoriteProduct = useCallback((projectId: string, productId: string) => {
    setProjects(prev =>
      prev.map(p =>
        p.id === projectId
          ? {
              ...p,
              products: p.products.map(prod =>
                prod.id === productId ? { ...prod, isFavorite: !prod.isFavorite } : prod
              ),
            }
          : p
      )
    );
  }, []);

  const resetCurrentProject = useCallback(() => {
    setCurrentProject({
      roomImageUri: null,
      roomStorageKey: null,
      roomImageId: null,
      roomSourceToken: null,
      roomType: null,
      selectedStyle: null,
      selectedCatalogItems: null,
      roomDimensions: null,
      moodId: null,
    });
  }, []);

  /**
   * Save a design concept as a variant of the project's room image.
   * Calls the API if a roomImageId is available; always stores locally.
   */
  const saveVariant = useCallback(
    async (
      projectId: string,
      design: Design,
      label?: string
    ): Promise<ImageVariant | null> => {
      const project = projects.find(p => p.id === projectId);
      if (!project) return null;

      // Don't create a duplicate for the same design
      if (project.variants[design.id]) return project.variants[design.id];

      let variant: ImageVariant | null = null;

      if (project.roomImageId) {
        try {
          if (project.roomStorageKey && !project.roomStorageKey.startsWith('mock/')) {
            // Real uploaded image → trigger the shared GPT Image 2 restyle.
            const restyleInput = {
              imageKey: design.imageKey,
              styleId: 'earthy-modern',
              roomType: project.roomType ?? undefined,
              label: label ?? design.name,
              dimensions: project.roomDimensions ?? undefined,
              moodId: project.moodId ?? undefined,
              pipelineVersion: 'v2-fresh' as const,
            };
            const remote = await restyleHomeImage(project.roomImageId, restyleInput);
            variant = {
              id: remote.id,
              parentId: remote.parentId,
              storageKey: remote.storageKey,
              kind: remote.kind,
              label: remote.label ?? null,
              createdAt: remote.createdAt,
              shopToken: remote.shopToken ?? null,
              reviewStatus: remote.reviewStatus,
              catalogWarnings: remote.catalogWarnings ?? [],
            };
          } else {
            // No real upload yet — fall back to creating a variant record with a
            // placeholder key so the flow still works end-to-end.
            const placeholderKey = `mock/variants/${project.roomImageId}/${design.imageKey}`;
            const remote = await createHomeImageVariant(project.roomImageId, {
              storageKey: placeholderKey,
              kind: 'restyle',
              label: label ?? design.name,
            });
            variant = {
              id: remote.id,
              parentId: remote.parentId,
              storageKey: remote.storageKey,
              kind: remote.kind,
              label: remote.label ?? null,
              createdAt: remote.createdAt,
            };
          }
        } catch {
          // Fall through to local-only variant
        }
      }

      // Create a local variant record if the API call wasn't possible or failed
      if (!variant) {
        variant = {
          id: `local-${projectId}-${design.id}`,
          parentId: project.roomImageId ?? projectId,
          storageKey: `mock/variants/${design.imageKey}`,
          kind: 'restyle',
          label: label ?? design.name,
          createdAt: new Date().toISOString(),
        };
      }

      const saved = variant;
      setProjects(prev => {
        const updated = prev.map(p =>
          p.id === projectId
            ? { ...p, variants: { ...p.variants, [design.id]: saved } }
            : p
        );
        persistUserProjects(updated);
        return updated;
      });

      return saved;
    },
    [projects, persistUserProjects]
  );

  /**
   * Store an already-generated variant into local project state without any API calls.
   * Skips if a variant for this designId already exists (idempotent).
   */
  const addGeneratedVariant = useCallback(
    (projectId: string, designId: string, variant: ImageVariant) => {
      setProjects(prev => {
        const project = prev.find(p => p.id === projectId);
        // Skip if this design slot already has a variant
        if (project?.variants[designId]) return prev;
        const updated = prev.map(p =>
          p.id === projectId
            ? { ...p, variants: { ...p.variants, [designId]: variant } }
            : p
        );
        persistUserProjects(updated);
        return updated;
      });
    },
    [persistUserProjects]
  );

  const addDesign = useCallback(
    (projectId: string, design: Design) => {
      setProjects(prev => {
        const updated = prev.map(project =>
          project.id === projectId
            ? { ...project, designs: [...project.designs, design] }
            : project
        );
        persistUserProjects(updated);
        return updated;
      });
    },
    [persistUserProjects]
  );

  /**
   * Delete a saved variant by design key. Removes it from local state and calls
   * the server if the variant has a real (non-local) id.
   */
  const deleteVariant = useCallback(
    async (projectId: string, designId: string): Promise<void> => {
      const project = projects.find(p => p.id === projectId);
      if (!project) return;

      const variant = project.variants[designId];
      if (!variant) return;

      // Attempt server-side deletion for persisted (non-local) variants
      if (project.roomImageId && !variant.id.startsWith('local-')) {
        try {
          await deleteHomeImageVariant(project.roomImageId, variant.id);
        } catch {
          // Best-effort; proceed with local removal regardless
        }
      }

      setProjects(prev => {
        const updated = prev.map(p => {
          if (p.id !== projectId) return p;
          const { [designId]: _removed, ...rest } = p.variants;
          return { ...p, variants: rest };
        });
        persistUserProjects(updated);
        return updated;
      });

      // Sync cleaned order to the server so the deleted variant's UUID is removed
      if (project.roomImageId) {
        const currentOrder = project.variantOrder ?? Object.keys(project.variants);
        const newOrderDesignIds = currentOrder.filter(id => id !== designId);
        const variantIds = newOrderDesignIds
          .map(id => project.variants[id]?.id)
          .filter((id): id is string => !!id && !id.startsWith('local-'));

        setHomeImageVariantOrder(project.roomImageId, variantIds).catch(() => {
          // Best-effort; local state is already updated
        });
      }
    },
    [projects, persistUserProjects]
  );

  /**
   * Rename a saved variant by its variant id.
   * Updates local state optimistically and syncs to the server when possible.
   */
  const renameVariant = useCallback(
    async (projectId: string, variantId: string, newLabel: string): Promise<void> => {
      const project = projects.find(p => p.id === projectId);
      if (!project) return;

      // Find which design key owns this variant
      const designEntry = Object.entries(project.variants).find(([, v]) => v.id === variantId);
      if (!designEntry) return;
      const [designId] = designEntry;

      // Optimistic local update
      setProjects(prev => {
        const updated = prev.map(p => {
          if (p.id !== projectId) return p;
          const variant = p.variants[designId];
          if (!variant) return p;
          return {
            ...p,
            variants: {
              ...p.variants,
              [designId]: { ...variant, label: newLabel },
            },
          };
        });
        persistUserProjects(updated);
        return updated;
      });

      // Sync to server for non-local variants
      if (project.roomImageId && !variantId.startsWith('local-')) {
        try {
          await renameHomeImageVariant(project.roomImageId, variantId, { label: newLabel });
        } catch {
          // Best-effort; local state already updated
        }
      }
    },
    [projects, persistUserProjects]
  );

  /**
   * Persist a new display order for a project's saved variants.
   * newOrderDesignIds is an array of design IDs (the keys of the variants Record).
   * Updates local state immediately and syncs to the server best-effort.
   */
  const reorderVariants = useCallback(
    (projectId: string, newOrderDesignIds: string[]) => {
      // Capture the current project so we can map design IDs → variant UUIDs
      // for the server call. We read from `projects` in the updater below.
      setProjects(prev => {
        const updated = prev.map(p =>
          p.id === projectId ? { ...p, variantOrder: newOrderDesignIds } : p
        );
        persistUserProjects(updated);

        // Fire-and-forget server sync after local state is settled
        const project = prev.find(p => p.id === projectId);
        if (project?.roomImageId) {
          // Map each design ID to its variant UUID (skip designs with no saved variant)
          const variantIds = newOrderDesignIds
            .map(designId => project.variants[designId]?.id)
            .filter((id): id is string => !!id && !id.startsWith('local-'));

          if (variantIds.length > 0) {
            setHomeImageVariantOrder(project.roomImageId, variantIds).catch(() => {
              // Best-effort — local order is already persisted
            });
          }
        }

        return updated;
      });
    },
    [persistUserProjects]
  );

  /**
   * Update an existing project's room image after a swap/re-take on the designs screen.
   */
  const updateProjectRoomImage = useCallback(
    (projectId: string, uri: string, storageKey: string | null, imageId: string | null) => {
      setProjects(prev => {
        const updated = prev.map(p =>
          p.id === projectId
            ? { ...p, roomImageUri: uri, roomStorageKey: storageKey, roomImageId: imageId }
            : p
        );
        persistUserProjects(updated);
        return updated;
      });
    },
    [persistUserProjects]
  );

  /**
   * Load variants for a project's room image from the API and merge into local state.
   * Also restores the server-saved variant order.
   */
  const loadVariants = useCallback(
    async (projectId: string): Promise<void> => {
      const project = projects.find(p => p.id === projectId);
      if (!project?.roomImageId) return;

      try {
        // Fetch variants and saved order in parallel
        const [remote, savedOrderIds] = await Promise.all([
          listHomeImageVariants(project.roomImageId),
          getHomeImageVariantOrder(project.roomImageId).catch(() => [] as string[]),
        ]);

        if (!remote.length) return;

        // Build a map of design.id → variant.
        // Prefer the label so refined concepts sharing an imageKey remain distinct.
        // Fall back to the storage key for legacy variants created before labels were reliable.
        const remoteByLabel: Record<string, ImageVariant> = {};
        // Also build a reverse map: variant UUID → design ID (for order reconstruction)
        const variantIdToDesignId: Record<string, string> = {};
        for (const r of remote) {
          const matchingDesign =
            project.designs.find(d => d.name === r.label) ??
            project.designs.find(d => r.storageKey.endsWith(`/${d.imageKey}`));
          if (matchingDesign) {
            remoteByLabel[matchingDesign.id] = {
              id: r.id,
              parentId: r.parentId,
              storageKey: r.storageKey,
              kind: r.kind,
              label: r.label ?? null,
              createdAt: r.createdAt,
              shopToken: r.shopToken ?? null,
              reviewStatus: r.reviewStatus,
              catalogWarnings: r.catalogWarnings ?? [],
              layoutProvenance: project.variants[matchingDesign.id]?.layoutProvenance ?? 'estimated',
            };
            variantIdToDesignId[r.id] = matchingDesign.id;
          }
        }

        if (Object.keys(remoteByLabel).length === 0) return;

        // Reconstruct variantOrder as design IDs from the saved server order
        let restoredOrder: string[] | undefined;
        if (savedOrderIds.length > 0) {
          const mapped = savedOrderIds
            .map(vid => variantIdToDesignId[vid])
            .filter((id): id is string => !!id);
          if (mapped.length > 0) restoredOrder = mapped;
        }

        setProjects(prev => {
          const updated = prev.map(p => {
            if (p.id !== projectId) return p;

            // Server is the authoritative source for persisted variants.
            // Local-only variants (ids starting with 'local-') are device-only and
            // have no server record, so we keep them as-is.
            // Any local copy of a server-managed variant must NOT override the server
            // response — otherwise a variant deleted on another device gets resurrected.
            const localOnlyVariants = Object.fromEntries(
              Object.entries(p.variants).filter(([, v]) => v.id.startsWith('local-'))
            );
            const mergedVariants = { ...localOnlyVariants, ...remoteByLabel };

            // Reconcile the variant order against the live merged variant map:
            // 1. Start from the local order (if any) or the server-restored order.
            // 2. Remove any design IDs whose variants are no longer in mergedVariants
            //    (stale UUIDs / deleted variants).
            // 3. Append any variants that are in mergedVariants but missing from the
            //    order (e.g. newly restored from the server).
            const baseOrder = p.variantOrder ?? restoredOrder;
            let reconciledOrder: string[] | undefined;
            if (baseOrder) {
              const filtered = baseOrder.filter(id => !!mergedVariants[id]);
              const orderSet = new Set(filtered);
              const appended = Object.keys(mergedVariants).filter(id => !orderSet.has(id));
              reconciledOrder = [...filtered, ...appended];
            }

            return {
              ...p,
              variants: mergedVariants,
              variantOrder: reconciledOrder,
            };
          });
          persistUserProjects(updated);
          return updated;
        });
      } catch {
        // Silently ignore — local state is the source of truth for now
      }
    },
    [projects, persistUserProjects]
  );

  const favoriteDesigns = projects.flatMap(p =>
    p.designs.filter(d => d.isFavorite).map(d => ({ project: p, design: d }))
  );

  const favoriteProducts = projects.flatMap(p =>
    p.products.filter(prod => prod.isFavorite).map(prod => ({ project: p, product: prod }))
  );

  return (
    <AppContext.Provider
      value={{
        projects,
        currentProject,
        userName,
        setUserName,
        setCurrentRoomImage,
        setCurrentStyle,
        setRoomType,
        setRoomDimensions,
        updateProjectRoomDimensions,
        setMoodId,
        setSelectedCatalogItems,
        saveProject,
        toggleFavoriteDesign,
        toggleFavoriteProduct,
        resetCurrentProject,
        saveVariant,
        addGeneratedVariant,
    addDesign,
        loadVariants,
        deleteVariant,
        renameVariant,
        reorderVariants,
        updateProjectRoomImage,
        favoriteDesigns,
        favoriteProducts,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useAppContext() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useAppContext must be used within AppProvider');
  return ctx;
}
