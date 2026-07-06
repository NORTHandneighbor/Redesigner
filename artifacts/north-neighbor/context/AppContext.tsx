import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

export interface StyleOption {
  id: string;
  name: string;
  label: string;
}

export interface Design {
  id: string;
  name: string;
  imageKey: 'concept1' | 'concept2';
  isFavorite: boolean;
}

export interface Product {
  id: string;
  name: string;
  price: number;
  category: 'chair' | 'table' | 'lamp' | 'rug' | 'sofa';
  isFavorite: boolean;
}

export interface Project {
  id: string;
  name: string;
  roomImageUri: string | null;
  /** Storage key returned by the API (e.g. /objects/uploads/uuid). null for un-uploaded images. */
  roomStorageKey: string | null;
  selectedStyle: StyleOption | null;
  designs: Design[];
  products: Product[];
  createdAt: string;
}

export interface CurrentProject {
  /** Local device URI shown as an immediate preview. */
  roomImageUri: string | null;
  /** Persisted storage key used after reload. */
  roomStorageKey: string | null;
  selectedStyle: StyleOption | null;
}

interface AppContextValue {
  projects: Project[];
  currentProject: CurrentProject;
  userName: string;
  setUserName: (name: string) => void;
  /** uri — local device URI for preview; storageKey — server key, null if not yet uploaded */
  setCurrentRoomImage: (uri: string, storageKey: string | null) => void;
  setCurrentStyle: (style: StyleOption) => void;
  saveProject: (designs: Design[]) => Promise<string>;
  toggleFavoriteDesign: (projectId: string, designId: string) => void;
  toggleFavoriteProduct: (projectId: string, productId: string) => void;
  resetCurrentProject: () => void;
  favoriteDesigns: { project: Project; design: Design }[];
  favoriteProducts: { project: Project; product: Product }[];
}

const AppContext = createContext<AppContextValue | null>(null);

const STORAGE_KEY = '@nn_projects_v2';
const NAME_KEY = '@nn_username_v1';

const MOCK_PROJECTS: Project[] = [
  {
    id: 'demo-1',
    name: 'Living Room Refresh',
    roomImageUri: null,
    roomStorageKey: null,
    selectedStyle: { id: 'warm-minimal', name: 'warm-minimal', label: 'Warm Minimal' },
    designs: [
      { id: 'd1', name: 'Concept 1 — Warm Neutrals', imageKey: 'concept1', isFavorite: true },
      { id: 'd2', name: 'Concept 2 — Organic Warmth', imageKey: 'concept2', isFavorite: false },
    ],
    products: [
      { id: 'p1', name: 'Linen Swivel Chair', price: 899, category: 'chair', isFavorite: true },
      { id: 'p2', name: 'Natural Wood Coffee Table', price: 649, category: 'table', isFavorite: false },
      { id: 'p3', name: 'Ceramic Table Lamp', price: 189, category: 'lamp', isFavorite: true },
      { id: 'p4', name: 'Vintage Style Rug', price: 479, category: 'rug', isFavorite: false },
    ],
    createdAt: new Date(Date.now() - 86400000 * 3).toISOString(),
  },
];

function generateProducts(): Product[] {
  return [
    { id: 'p1', name: 'Linen Swivel Chair', price: 899, category: 'chair', isFavorite: false },
    { id: 'p2', name: 'Natural Wood Coffee Table', price: 649, category: 'table', isFavorite: false },
    { id: 'p3', name: 'Ceramic Table Lamp', price: 189, category: 'lamp', isFavorite: false },
    { id: 'p4', name: 'Vintage Style Rug', price: 479, category: 'rug', isFavorite: false },
    { id: 'p5', name: 'Boucle Accent Sofa', price: 1299, category: 'sofa', isFavorite: false },
  ];
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [projects, setProjects] = useState<Project[]>(MOCK_PROJECTS);
  const [userName, setUserNameState] = useState<string>('');
  const [currentProject, setCurrentProject] = useState<CurrentProject>({
    roomImageUri: null,
    roomStorageKey: null,
    selectedStyle: null,
  });

  useEffect(() => {
    (async () => {
      try {
        const stored = await AsyncStorage.getItem(STORAGE_KEY);
        if (stored) {
          const parsed = JSON.parse(stored) as Project[];
          setProjects([...MOCK_PROJECTS, ...parsed]);
        }
        const storedName = await AsyncStorage.getItem(NAME_KEY);
        if (storedName) setUserNameState(storedName);
      } catch {}
    })();
  }, []);

  const setUserName = useCallback(async (name: string) => {
    setUserNameState(name);
    await AsyncStorage.setItem(NAME_KEY, name);
  }, []);

  const setCurrentRoomImage = useCallback((uri: string, storageKey: string | null) => {
    setCurrentProject(prev => ({ ...prev, roomImageUri: uri, roomStorageKey: storageKey }));
  }, []);

  const setCurrentStyle = useCallback((style: StyleOption) => {
    setCurrentProject(prev => ({ ...prev, selectedStyle: style }));
  }, []);

  const saveProject = useCallback(async (designs: Design[]): Promise<string> => {
    const id = Date.now().toString() + Math.random().toString(36).substr(2, 9);
    const newProject: Project = {
      id,
      name: currentProject.selectedStyle
        ? `${currentProject.selectedStyle.label} Design`
        : 'New Design',
      roomImageUri: currentProject.roomImageUri,
      roomStorageKey: currentProject.roomStorageKey,
      selectedStyle: currentProject.selectedStyle,
      designs,
      products: generateProducts(),
      createdAt: new Date().toISOString(),
    };
    setProjects(prev => {
      const updated = [newProject, ...prev];
      const userProjects = updated.filter(p => p.id !== 'demo-1');
      AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(userProjects)).catch(() => {});
      return updated;
    });
    return id;
  }, [currentProject]);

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
    setCurrentProject({ roomImageUri: null, roomStorageKey: null, selectedStyle: null });
  }, []);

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
        saveProject,
        toggleFavoriteDesign,
        toggleFavoriteProduct,
        resetCurrentProject,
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
