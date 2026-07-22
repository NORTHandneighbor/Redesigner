import React, { useState, useRef } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster, toast } from 'sonner';
import { UploadCloud, Loader2, Maximize, Download, RotateCcw } from 'lucide-react';
import { useProcessImage, ImageProcessInputModel } from '@workspace/api-client-react';

import { Button, Textarea, Slider, cn } from './components/ui';

const queryClient = new QueryClient();

// Data Types
type SourceImage = { storageKey: string; previewUrl: string };
type GenerationResult = { outputUrl: string; outputStorageKey: string; model: string; prompt: string };
type HistoryEntry = { id: string; sourcePreviewUrl: string; result: GenerationResult; createdAt: Date };

// Upload Function
async function uploadImage(file: File): Promise<SourceImage> {
  const formData = new FormData();
  formData.append('file', file);
  const base = import.meta.env.BASE_URL.replace(/\/$/, '');
  const res = await fetch(`${base}/api/image-gen/upload`, { method: 'POST', body: formData });
  if (!res.ok) throw new Error('Upload failed');
  return res.json();
}

function CompareSlider({ before, after }: { before: string, after: string }) {
  const [position, setPosition] = useState(50);
  const containerRef = useRef<HTMLDivElement>(null);
  const isDragging = useRef(false);

  const handleMove = (clientX: number) => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(clientX - rect.left, rect.width));
    setPosition((x / rect.width) * 100);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    isDragging.current = true;
    handleMove(e.clientX);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!isDragging.current) return;
    handleMove(e.clientX);
  };

  const onPointerUp = (e: React.PointerEvent) => {
    isDragging.current = false;
    e.currentTarget.releasePointerCapture(e.pointerId);
  };

  return (
    <div
      ref={containerRef}
      className="relative w-full h-full overflow-hidden select-none cursor-ew-resize rounded-xl border border-border shadow-2xl bg-black/5"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      {/* After image (full width, sits at back) */}
      <img src={after} alt="After" className="absolute inset-0 w-full h-full object-contain pointer-events-none" draggable={false} />

      {/* Before image (clipped, sits on top) */}
      <div
        className="absolute inset-0 overflow-hidden pointer-events-none"
        style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}
      >
        <img src={before} alt="Before" className="absolute inset-0 w-full h-full object-contain pointer-events-none bg-black" draggable={false} />
      </div>

      {/* Slider line */}
      <div
        className="absolute top-0 bottom-0 w-1 bg-white pointer-events-none drop-shadow-md"
        style={{ left: `calc(${position}% - 2px)` }}
      >
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-8 h-8 bg-white rounded-full flex items-center justify-center shadow-xl ring-4 ring-black/10">
          <div className="flex gap-[3px]">
            <div className="w-[2px] h-3 bg-gray-400 rounded-full" />
            <div className="w-[2px] h-3 bg-gray-400 rounded-full" />
          </div>
        </div>
      </div>
    </div>
  );
}

function MainStudio() {
  const [sourceImage, setSourceImage] = useState<SourceImage | null>(null);
  const [isUploading, setIsUploading] = useState(false);

  const [model, setModel] = useState<'flux' | 'controlnet'>('flux');
  const [prompt, setPrompt] = useState('');
  const [negativePrompt, setNegativePrompt] = useState('');
  const [strength, setStrength] = useState(0.75);
  const [steps, setSteps] = useState(28);

  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [currentEntryId, setCurrentEntryId] = useState<string | null>(null);

  const processMutation = useProcessImage();

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      toast.error('File size exceeds 20MB limit');
      return;
    }
    setIsUploading(true);
    try {
      const result = await uploadImage(file);
      setSourceImage(result);
      setCurrentEntryId(null);
    } catch (err) {
      toast.error('Failed to upload image');
    } finally {
      setIsUploading(false);
      if (e.target) e.target.value = '';
    }
  };

  const handleModelChange = (m: 'flux' | 'controlnet') => {
    setModel(m);
    if (m === 'flux' && steps === 20) setSteps(28);
    if (m === 'controlnet' && steps === 28) setSteps(20);
  };

  const handleGenerate = () => {
    if (!sourceImage || !prompt.trim()) return;

    processMutation.mutate(
      {
        data: {
          storageKey: sourceImage.storageKey,
          model: model as ImageProcessInputModel,
          prompt: prompt.trim(),
          negativePrompt: negativePrompt.trim() || undefined,
          strength,
          steps
        }
      },
      {
        onSuccess: (res) => {
          const entry: HistoryEntry = {
            id: crypto.randomUUID(),
            sourcePreviewUrl: sourceImage.previewUrl,
            result: res as GenerationResult,
            createdAt: new Date()
          };
          setHistory(prev => [entry, ...prev]);
          setCurrentEntryId(entry.id);
          toast.success('Generation complete');
        },
        onError: (err) => {
          toast.error(err.error?.error || 'Generation failed');
        }
      }
    );
  };

  return (
    <div className="min-h-[100dvh] w-full flex flex-col lg:flex-row bg-background text-foreground font-sans selection:bg-primary/30">
      {/* SIDEBAR */}
      <aside className="w-full lg:w-[400px] xl:w-[440px] shrink-0 border-r border-border bg-card flex flex-col h-[100dvh] shadow-[4px_0_24px_rgba(0,0,0,0.02)] z-10">
        {/* Header */}
        <div className="px-8 py-6 border-b border-border bg-card/50 backdrop-blur sticky top-0 z-20">
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-3">
            <span className="w-2.5 h-2.5 rounded-full bg-primary shadow-[0_0_12px_rgba(var(--primary),0.8)] animate-pulse" />
            Image Studio
          </h1>
          <p className="text-xs text-muted-foreground mt-2 font-mono tracking-wider">REPLICATE // V1.0</p>
        </div>

        <div className="flex-1 overflow-y-auto p-8 space-y-10 custom-scrollbar">
          {/* Upload Zone */}
          <section className="space-y-4">
            <div className="flex items-center justify-between">
               <h2 className="text-sm font-bold uppercase tracking-widest text-foreground/80">Source</h2>
            </div>
            {sourceImage ? (
              <div className="relative group rounded-xl overflow-hidden border border-border bg-muted/30 aspect-video flex items-center justify-center shadow-inner">
                <img src={sourceImage.previewUrl} alt="Source" className="w-full h-full object-cover" />
                <div className="absolute inset-0 bg-background/60 backdrop-blur-sm opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                  <Button variant="secondary" className="shadow-lg font-mono text-xs uppercase tracking-wider" onClick={() => { setSourceImage(null); setCurrentEntryId(null); }}>
                    <RotateCcw className="w-4 h-4 mr-2" /> Replace
                  </Button>
                </div>
              </div>
            ) : (
              <label className="flex flex-col items-center justify-center w-full aspect-video border-2 border-dashed border-border rounded-xl cursor-pointer bg-muted/10 hover:bg-muted/30 hover:border-primary/50 transition-all group">
                {isUploading ? (
                  <div className="flex flex-col items-center gap-3">
                    <Loader2 className="w-6 h-6 text-primary animate-spin" />
                    <span className="text-xs font-mono text-muted-foreground uppercase tracking-wider">Uploading...</span>
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-2 group-hover:scale-105 transition-transform duration-300">
                    <div className="w-12 h-12 rounded-full bg-background border border-border flex items-center justify-center shadow-sm mb-2 group-hover:shadow-md transition-shadow">
                      <UploadCloud className="w-5 h-5 text-foreground/70" />
                    </div>
                    <span className="text-sm font-semibold">Drop or click to upload</span>
                    <span className="text-xs text-muted-foreground font-mono">JPEG, PNG, WEBP (Max 20MB)</span>
                  </div>
                )}
                <input type="file" className="hidden" accept="image/jpeg,image/png,image/webp" onChange={handleFileSelect} disabled={isUploading} />
              </label>
            )}
          </section>

          {/* Model Selection */}
          <section className="space-y-4">
            <h2 className="text-sm font-bold uppercase tracking-widest text-foreground/80">Model</h2>
            <div className="grid grid-cols-2 gap-3">
              <button
                className={cn("p-4 border rounded-xl text-left transition-all relative overflow-hidden", model === 'flux' ? "border-primary bg-primary/[0.03] shadow-[0_0_0_1px_rgba(var(--primary),1)]" : "border-border hover:border-foreground/30 bg-background")}
                onClick={() => handleModelChange('flux')}
              >
                <div className="font-bold text-sm font-sans">FLUX Dev</div>
                <div className="text-xs text-muted-foreground mt-1 font-mono leading-relaxed">Creative reimagining</div>
              </button>
              <button
                className={cn("p-4 border rounded-xl text-left transition-all relative overflow-hidden", model === 'controlnet' ? "border-primary bg-primary/[0.03] shadow-[0_0_0_1px_rgba(var(--primary),1)]" : "border-border hover:border-foreground/30 bg-background")}
                onClick={() => handleModelChange('controlnet')}
              >
                <div className="font-bold text-sm font-sans">ControlNet</div>
                <div className="text-xs text-muted-foreground mt-1 font-mono leading-relaxed">Structure preserving</div>
              </button>
            </div>
          </section>

          {/* Prompts */}
          <section className="space-y-5">
            <div className="space-y-3">
              <h2 className="text-sm font-bold uppercase tracking-widest text-foreground/80 flex gap-2">
                Prompt <span className="text-primary">*</span>
              </h2>
              <Textarea
                placeholder="Describe the desired output in detail..."
                className="min-h-[120px] resize-none text-base leading-relaxed bg-background"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
              />
            </div>
            <div className="space-y-3">
              <h2 className="text-sm font-bold uppercase tracking-widest text-foreground/80">Negative Prompt</h2>
              <Textarea
                placeholder="What to avoid (e.g., blurry, text, distortion)..."
                className="min-h-[80px] resize-none text-sm text-muted-foreground bg-background"
                value={negativePrompt}
                onChange={(e) => setNegativePrompt(e.target.value)}
              />
            </div>
          </section>

          {/* Sliders */}
          <section className="space-y-8 pt-6 border-t border-border/50">
            <div className="space-y-5">
              <div className="flex justify-between items-center">
                <h2 className="text-sm font-bold uppercase tracking-widest text-foreground/80">Strength</h2>
                <span className="font-mono text-xs bg-muted px-2 py-1 rounded text-foreground font-semibold">{strength.toFixed(2)}</span>
              </div>
              <Slider value={[strength]} min={0} max={1} step={0.01} onValueChange={(v) => setStrength(v[0])} />
            </div>
            <div className="space-y-5">
              <div className="flex justify-between items-center">
                <h2 className="text-sm font-bold uppercase tracking-widest text-foreground/80">Steps</h2>
                <span className="font-mono text-xs bg-muted px-2 py-1 rounded text-foreground font-semibold">{steps}</span>
              </div>
              <Slider value={[steps]} min={1} max={50} step={1} onValueChange={(v) => setSteps(v[0])} />
            </div>
          </section>
        </div>

        <div className="p-6 border-t border-border bg-card/80 backdrop-blur sticky bottom-0 z-20">
          <Button
            className="w-full h-14 text-base font-bold tracking-wide shadow-[0_8px_20px_-8px_rgba(var(--primary),0.6)] hover:shadow-[0_8px_24px_-4px_rgba(var(--primary),0.8)] transition-all"
            size="lg"
            onClick={handleGenerate}
            disabled={!sourceImage || !prompt.trim() || processMutation.isPending}
          >
            {processMutation.isPending ? (
              <span className="flex items-center gap-3 font-mono text-sm uppercase tracking-widest">
                <Loader2 className="w-4 h-4 animate-spin" /> Processing...
              </span>
            ) : (
              "Generate"
            )}
          </Button>
        </div>
      </aside>

      {/* MAIN VIEWER */}
      <main className="flex-1 flex flex-col h-[100dvh] overflow-hidden bg-background relative z-0">
        <div className="flex-1 p-6 lg:p-10 flex flex-col relative overflow-hidden">
           {/* Decorative background grid */}
           <div className="absolute inset-0 bg-[url('data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iNDAiIGhlaWdodD0iNDAiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+PGRlZnM+PHBhdHRlcm4gaWQ9ImdyaWQiIHdpZHRoPSI0MCIgaGVpZ2h0PSI0MCIgcGF0dGVyblVuaXRzPSJ1c2VyU3BhY2VPblVzZSI+PHBhdGggZD0iTSAwIDEwIEwgNDAgMTAgTSAxMCAwIEwgMTAgNDAiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzAwMCIgc3Ryb2tlLW9wYWNpdHk9IjAuMDMiIHN0cm9rZS13aWR0aD0iMSIvPjwvcGF0dGVybj48L2RlZnM+PHJlY3Qgd2lkdGg9IjEwMCUiIGhlaWdodD0iMTAwJSIgZmlsbD0idXJsKCNncmlkKSIvPjwvc3ZnPg==')] opacity-50 pointer-events-none" />

           {currentEntryId ? (() => {
              const entry = history.find(e => e.id === currentEntryId);
              if (!entry) return null;
              return (
                <div className="w-full h-full flex flex-col relative z-10 animate-in fade-in duration-700">
                  <div className="absolute top-4 right-4 z-20 flex gap-3">
                    <Button variant="outline" size="sm" className="font-mono text-xs uppercase tracking-wider bg-background/80 backdrop-blur shadow-sm border-border" asChild>
                      <a href={entry.result.outputUrl} download target="_blank" rel="noreferrer">
                        <Download className="w-4 h-4 mr-2" /> Download
                      </a>
                    </Button>
                  </div>
                  <div className="flex-1 flex items-center justify-center p-4">
                    <div className="w-full max-w-6xl aspect-[4/3] lg:aspect-[16/9] mx-auto">
                      <CompareSlider before={entry.sourcePreviewUrl} after={entry.result.outputUrl} />
                    </div>
                  </div>
                </div>
              );
           })() : processMutation.isPending ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center space-y-8 relative z-10 animate-in fade-in">
                <div className="relative">
                   <div className="w-24 h-24 rounded-full border-4 border-primary/20 border-t-primary animate-spin" />
                   <div className="absolute inset-0 flex items-center justify-center">
                      <div className="w-16 h-16 rounded-full border-4 border-foreground/10 border-b-foreground animate-[spin_2s_linear_reverse]" />
                   </div>
                </div>
                <div className="space-y-3 max-w-sm">
                  <h3 className="text-2xl font-bold tracking-tight">Synthesizing Pixels</h3>
                  <p className="text-sm text-muted-foreground font-mono leading-relaxed">
                    Running {model === 'flux' ? 'FLUX Dev' : 'ControlNet Canny'} pipeline.<br />
                    This usually takes 30-90 seconds.
                  </p>
                </div>
              </div>
           ) : sourceImage ? (
              <div className="flex-1 flex items-center justify-center p-4 relative z-10 animate-in fade-in">
                <div className="relative max-w-4xl w-full aspect-video rounded-2xl overflow-hidden border border-border shadow-2xl bg-card">
                  <img src={sourceImage.previewUrl} alt="Ready" className="w-full h-full object-contain opacity-40 grayscale" />
                  <div className="absolute inset-0 flex items-center justify-center bg-background/20 backdrop-blur-[2px]">
                    <div className="bg-background/90 backdrop-blur-md px-8 py-4 rounded-xl border border-border shadow-2xl flex flex-col items-center gap-3">
                      <div className="w-2 h-2 rounded-full bg-primary animate-pulse" />
                      <p className="text-sm font-bold font-mono uppercase tracking-widest text-foreground">Awaiting Prompt</p>
                    </div>
                  </div>
                </div>
              </div>
           ) : (
              <div className="flex-1 flex items-center justify-center relative z-10">
                <div className="text-center space-y-6">
                  <div className="w-32 h-32 rounded-full bg-card mx-auto flex items-center justify-center border-2 border-dashed border-border shadow-sm">
                    <Maximize className="w-10 h-10 text-muted-foreground opacity-30" />
                  </div>
                  <div className="space-y-2">
                     <p className="text-muted-foreground font-mono text-sm uppercase tracking-widest">Workspace Empty</p>
                     <p className="text-xs text-muted-foreground/60 max-w-xs mx-auto">Upload a source image to begin the transformation process.</p>
                  </div>
                </div>
              </div>
           )}
        </div>

        {/* HISTORY STRIP */}
        <div className="h-44 border-t border-border bg-card/80 backdrop-blur shrink-0 flex flex-col relative z-20">
          <div className="px-8 py-3 border-b border-border flex justify-between items-center bg-muted/20">
             <h3 className="text-xs font-bold uppercase tracking-widest text-foreground/70 flex items-center gap-2">
               <span className="w-1.5 h-1.5 rounded-full bg-foreground/30" />
               Session History
             </h3>
             <span className="text-xs font-mono text-muted-foreground bg-background px-2 py-0.5 rounded border border-border shadow-sm">{history.length} items</span>
          </div>
          <div className="flex-1 overflow-x-auto p-5 flex gap-5 items-center custom-scrollbar">
             {history.length === 0 ? (
                <div className="h-full w-full flex items-center justify-center">
                  <p className="text-xs text-muted-foreground font-mono uppercase tracking-widest opacity-50">No generations yet</p>
                </div>
             ) : (
                history.map(entry => (
                   <button
                      key={entry.id}
                      className={cn(
                         "relative h-full aspect-[4/3] rounded-xl overflow-hidden border-2 transition-all shrink-0 group shadow-sm",
                         currentEntryId === entry.id ? "border-primary shadow-[0_0_15px_rgba(var(--primary),0.3)] scale-[1.02]" : "border-border hover:border-foreground/40 bg-muted/30"
                      )}
                      onClick={() => setCurrentEntryId(entry.id)}
                   >
                      <img src={entry.result.outputUrl} alt="Generated" className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-110" />
                      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-background via-background/80 to-transparent pt-8 pb-3 px-3 text-left opacity-0 group-hover:opacity-100 transition-opacity">
                         <p className="text-[10px] font-bold text-foreground font-mono uppercase tracking-wider truncate">{entry.result.model}</p>
                      </div>
                      {currentEntryId === entry.id && (
                        <div className="absolute top-2 right-2 w-2 h-2 rounded-full bg-primary shadow-[0_0_8px_rgba(var(--primary),1)]" />
                      )}
                   </button>
                ))
             )}
          </div>
        </div>
      </main>
    </div>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <MainStudio />
      <Toaster position="top-right" theme="light" />
    </QueryClientProvider>
  );
}

export default App;
