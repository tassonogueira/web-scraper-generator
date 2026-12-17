import React, { useState, useEffect } from "react";
import { ScraperConfig } from "./types";
import AICustomizer from "./components/AICustomizer";
import { 
  Terminal, 
  Sliders, 
  Code, 
  Sparkles, 
  ShieldAlert, 
  Download, 
  Check, 
  RefreshCw, 
  Search, 
  Image as ImageIcon, 
  DollarSign, 
  CheckSquare, 
  Square, 
  ExternalLink, 
  FileSpreadsheet, 
  Play, 
  BookOpen, 
  AlertCircle, 
  Cpu, 
  Layers,
  Copy,
  Info
} from "lucide-react";

interface ScrapedProduct {
  name: string;
  imageUrl: string;
  price: string;
  siteUrl: string;
}

function getProductKey(p: ScrapedProduct): string {
  return `${p.siteUrl || ""}::${p.imageUrl || ""}`;
}

function isSafeHttpUrl(url: string | undefined): boolean {
  if (!url) return false;
  return /^https?:\/\//i.test(url.trim());
}

export default function App() {
  const [config, setConfig] = useState<ScraperConfig>({
    baseUrl: "",
    modo: "site",
    destino: "./produtos_baixados",
    force: false,
    delay: 0.5,
    timeout: 15,
    seletorManual: "",
    debug: false,
    maxPages: 5,
  });

  const [leftTab, setLeftTab] = useState<"setup" | "ai">("setup");
  const [scraping, setScraping] = useState(false);
  const [scrapingError, setScrapingError] = useState<string | null>(null);
  const [products, setProducts] = useState<ScrapedProduct[]>([]);
  const [selectedUrls, setSelectedUrls] = useState<string[]>([]);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const [searchQuery, setSearchQuery] = useState("");
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);

  // States for dynamic e-commerce mapping / discovery
  const [useSmartAI, setUseSmartAI] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [discoveredPlatform, setDiscoveredPlatform] = useState<string | null>(null);
  const [discoveredExplanation, setDiscoveredExplanation] = useState<string | null>(null);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);

  // Onboarding workflow steps: 1: Map/Discover, 2: CustomizeSelectors, 3: Run/Download
  const [activeStep, setActiveStep] = useState<1 | 2 | 3>(1);
  const [savedSites, setSavedSites] = useState<string[]>([]);
  const [step1Mode, setStep1Mode] = useState<"preset" | "custom">("custom");
  const [categorySearch, setCategorySearch] = useState("");

  // Sugestões salvas: somente links que o usuário realmente usou.
  // A chave antiga era semeada com sites prontos; ela é removida na primeira carga.
  useEffect(() => {
    try {
      localStorage.removeItem("scraped_sites_suggestions");
      const stored = localStorage.getItem("scraper_saved_suggestions_v2");
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) setSavedSites(parsed.filter((x) => typeof x === "string"));
      }
    } catch (e) {
      console.warn("Storage inacessível:", e);
    }
  }, []);

  const removeSavedSite = (site: string) => {
    setSavedSites(prev => {
      const updated = prev.filter(x => x !== site);
      try { localStorage.setItem("scraper_saved_suggestions_v2", JSON.stringify(updated)); } catch (_) {}
      return updated;
    });
  };

  const clearSavedSites = () => {
    setSavedSites([]);
    try { localStorage.removeItem("scraper_saved_suggestions_v2"); } catch (_) {}
  };

  // Registry site usage to suggestions
  const saveSiteToHistory = (urlStr: string) => {
    if (!urlStr || urlStr.startsWith("[")) return;
    try {
      let cleanUrl = urlStr.trim();
      let domain = cleanUrl;
      if (cleanUrl.startsWith("http")) {
        const u = new URL(cleanUrl);
        domain = u.origin;
      }
      setSavedSites(prev => {
        const updated = [domain, ...prev.filter(x => x !== domain)].slice(0, 8);
        try {
          localStorage.setItem("scraper_saved_suggestions_v2", JSON.stringify(updated));
        } catch (_) {}
        return updated;
      });
    } catch (_) {}
  };

  const handleDiscoverStructure = async () => {
    if (!config.baseUrl || config.baseUrl.trim().length === 0 || config.baseUrl.startsWith("[")) {
      setDiscoveryError("Por favor, digite uma URL direta válida de catálogo ou página para mapear.");
      return;
    }

    setDiscovering(true);
    setDiscoveryError(null);
    setDiscoveredPlatform(null);
    setDiscoveredExplanation(null);

    try {
      const targetCleanUrl = config.baseUrl.trim();
      const response = await fetch("/api/scrape/discovery", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: targetCleanUrl })
      });

      let data: any = {};
      const contentType = response.headers.get("content-type");
      if (contentType && contentType.includes("application/json")) {
        data = await response.json();
      } else {
        const text = await response.text();
        throw new Error(`Erro no servidor (${response.status}): ${text.substring(0, 150)}`);
      }

      if (!response.ok) {
        throw new Error(data.error || "Erro ao mapear a estrutura do site indicado.");
      }

      if (data.categories && data.categories.length > 0) {
        setAvailableCategories(data.categories);
        // Select the first category by default
        const firstCategoryUrl = data.categories[0].url;
        setSelectedCategories([firstCategoryUrl]);
        setConfig(c => ({ 
          ...c, 
          baseUrl: firstCategoryUrl,
          seletorManual: data.suggestedSelectors && data.suggestedSelectors.length > 0 ? data.suggestedSelectors[0] : c.seletorManual
        }));
        setDiscoveredPlatform(data.detectedStoreType || "Custom");
        setDiscoveredExplanation(data.explanation || "Estrutura do site carregada com sucesso.");
        
        // Save to suggestion cache
        saveSiteToHistory(targetCleanUrl);
        setStep1Mode("preset");
        setCategorySearch("");
        // Advance step to Step 2 (refining selectors or reviewing them)
        setActiveStep(2);
      } else {
        throw new Error("Não foi possível detectar categorias correspondentes nesta URL.");
      }
    } catch (err: any) {
      console.warn(err);
      setDiscoveryError(err.message || "Falha ao conectar na rotina de descoberta.");
    } finally {
      setDiscovering(false);
    }
  };

  const [availableCategories, setAvailableCategories] = useState<{ label: string; url: string }[]>([]);

  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);

  const handleToggleCategory = (url: string) => {
    setSelectedCategories(prev => {
      let next;
      if (prev.includes(url)) {
        next = prev.filter(u => u !== url);
      } else {
        next = [...prev, url];
      }

      if (next.length === 1) {
        setConfig(c => ({ ...c, baseUrl: next[0] }));
      } else if (next.length > 1) {
        setConfig(c => ({ ...c, baseUrl: `[Multi-seleção: ${next.length} categorias selecionadas]` }));
      } else {
        setConfig(c => ({ ...c, baseUrl: "" }));
      }
      return next;
    });
  };

  const handleSelectAllCategories = () => {
    const allUrls = availableCategories.map(c => c.url);
    setSelectedCategories(allUrls);
    setConfig(c => ({ ...c, baseUrl: `[Todas as categorias selecionadas: ${allUrls.length}]` }));
  };

  const handleClearCategories = () => {
    setSelectedCategories([]);
    setConfig(c => ({ ...c, baseUrl: "" }));
  };

  // Fetch real categories list dynamically when the base/category URL is modified
  useEffect(() => {
    // Avoid fetching if empty or special multi-category formatted string
    if (!config.baseUrl || config.baseUrl.trim() === "" || config.baseUrl.startsWith("[")) {
      return;
    }

    const targetQueryUrl = config.baseUrl.trim();

    // Fast client-side check: only fetch categories if it's a valid and complete HTTP/S URL
    try {
      const parsed = new URL(targetQueryUrl);
      if (!parsed.protocol.startsWith("http")) {
        return;
      }
      if (parsed.hostname.length < 6 || !parsed.hostname.includes(".") || parsed.hostname.endsWith(".")) {
        return; // Incomplete domain being typed
      }
    } catch (_) {
      return; // Not a valid URL structure yet
    }

    const abortController = new AbortController();

    // Debounce the call by 600ms to allow typing without firing API requests on every keystroke
    const debounceTimer = setTimeout(() => {
      fetch(`/api/categories?url=${encodeURIComponent(targetQueryUrl)}`, { signal: abortController.signal })
        .then(res => {
          if (!res.ok) return null;
          const contentType = res.headers.get("content-type");
          if (contentType && contentType.includes("application/json")) {
            return res.json();
          }
          return null;
        })
        .then(data => {
          if (data && data.categories && data.categories.length > 0) {
            setAvailableCategories(data.categories);
          }
        })
        .catch(err => {
          if (err.name !== "AbortError") {
            console.warn("Erro ao carregar categorias dinâmicas:", err);
          }
        });
    }, 600);

    return () => {
      clearTimeout(debounceTimer);
      abortController.abort();
    };
  }, [config.baseUrl]);

  // Performs real-time scraping on backend
  const handleStartScrape = async () => {
    setScraping(true);
    setScrapingError(null);

    const isMultiCategory = selectedCategories.length > 0;
    const bodyPayload = isMultiCategory
      ? { urls: selectedCategories, cssSelector: config.seletorManual, useSmartAI, maxPages: config.maxPages }
      : { url: config.baseUrl, cssSelector: config.seletorManual, useSmartAI, maxPages: config.maxPages };

    try {
      const response = await fetch("/api/scrape/run", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(bodyPayload)
      });

      let data: any = {};
      const contentType = response.headers.get("content-type");
      if (contentType && contentType.includes("application/json")) {
        data = await response.json();
      } else {
        const text = await response.text();
        throw new Error(`Erro no servidor (${response.status}): ${text.substring(0, 150)}`);
      }

      if (!response.ok) {
        throw new Error(data.error || "Ocorreu uma falha inesperada na extração.");
      }

      if (data.products && data.products.length > 0) {
        setProducts(data.products);
        setFailedImages({});
        // Autoselect all items initially using unique product key
        setSelectedUrls(data.products.map((p: ScrapedProduct) => getProductKey(p)));
        // Save to suggestion cache
        saveSiteToHistory(config.baseUrl);
        // Advance step to Step 3 (Review / Download results)
        setActiveStep(3);
      } else {
        setProducts([]);
        setSelectedUrls([]);
        setFailedImages({});
        setScrapingError("Nenhum produto foi encontrado na URL com os seletores ativos. Experimente ajustar os seletores ou usar a IA para adaptá-los.");
      }
    } catch (err: any) {
      console.warn(err);
      setScrapingError(err.message || "Erro de rede ao conectar à rotina de varredura.");
    } finally {
      setScraping(false);
    }
  };

  // Handles zip downloads
  const handleDownloadZip = async () => {
    const selectedItems = products.filter(p => selectedUrls.includes(getProductKey(p)) && isSafeHttpUrl(p.imageUrl));
    if (selectedItems.length === 0) return;

    setDownloadingZip(true);
    try {
      const response = await fetch("/api/scrape/download-zip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: selectedItems })
      });

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error || "Erro no empacotamento das mídias.");
      }
      
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `imagens_coletadas_${new Date().toISOString().slice(0,10)}.zip`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (err: any) {
      console.warn(err);
      setScrapingError(err.message || "Falha ao gerar e transferir arquivo ZIP.");
    } finally {
      setDownloadingZip(false);
    }
  };

  // Handles clientside CSV spreadsheet download
  const handleExportCSV = () => {
    const selectedItems = products.filter(p => selectedUrls.includes(getProductKey(p)));
    if (selectedItems.length === 0) return;

    const headers = ["ID", "Nome do Produto", "Preco Extraido", "Link da Imagem", "Link da Fonte"];
    const rows = selectedItems.map((item, idx) => [
      idx + 1,
      `"${item.name.replace(/"/g, '""')}"`,
      `"${item.price.replace(/"/g, '""')}"`,
      `"${item.imageUrl.replace(/"/g, '""')}"`,
      `"${item.siteUrl.replace(/"/g, '""')}"`
    ]);

    const csvContent = "\uFEFF" + [headers.join(","), ...rows.map(e => e.join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `produtos_extraidos_${new Date().toISOString().slice(0,10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Handles JSON catalog export
  const handleExportJSON = () => {
    const selectedItems = products.filter(p => selectedUrls.includes(getProductKey(p)));
    if (selectedItems.length === 0) return;

    const jsonString = JSON.stringify(selectedItems, null, 2);
    const blob = new Blob([jsonString], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `produtos_extraidos_${new Date().toISOString().slice(0,10)}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Multi-selection mechanics
  const toggleSelectAll = () => {
    if (selectedUrls.length === products.length) {
      setSelectedUrls([]);
    } else {
      setSelectedUrls(products.map(p => getProductKey(p)));
    }
  };

  const toggleSelectProduct = (keyStr: string) => {
    if (selectedUrls.includes(keyStr)) {
      setSelectedUrls(prev => prev.filter(u => u !== keyStr));
    } else {
      setSelectedUrls(prev => [...prev, keyStr]);
    }
  };

  const copyToClipboard = (text: string, idx: number) => {
    navigator.clipboard.writeText(text);
    setCopiedIndex(idx);
    setTimeout(() => setCopiedIndex(null), 1500);
  };

  // Filter products locally by search string
  const filteredProducts = products.filter(p => 
    p.name.toLowerCase().includes(searchQuery.toLowerCase()) || 
    p.price.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans select-none selection:bg-emerald-500/30 selection:text-emerald-300">
      {/* Background ambient accents */}
      <div className="absolute top-0 left-1/4 w-96 h-96 bg-emerald-500/5 rounded-full blur-[120px] pointer-events-none" />
      <div className="absolute bottom-20 right-10 w-80 h-80 bg-cyan-500/5 rounded-full blur-[100px] pointer-events-none" />

      {/* Top Banner Header */}
      <header className="bg-slate-900/70 backdrop-blur-md border-b border-slate-850/80 sticky top-0 z-40 px-4 py-3 sm:px-6 sm:py-4">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="bg-gradient-to-tr from-emerald-600 to-cyan-500 p-2 rounded-xl shadow-lg shadow-emerald-500/10">
              <Layers className="w-5 h-5 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-tight text-white leading-none">
                  Web Scraper Generator
                </h1>
              </div>
              <p className="hidden sm:block text-xs text-slate-400 mt-1">
                Extraia imagens, nomes e preços de e-commerce instantaneamente em arquivos ZIP, CSV ou JSON
              </p>
            </div>
          </div>
        </div>
      </header>

      {/* Dashboard Grid Workspace */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start relative z-10">
        
        {/* Hero: link primeiro, de cara */}
        <section className="col-span-full bg-slate-900 border border-emerald-500/40 rounded-xl p-4 sm:p-5 shadow-xl">
          <h2 className="text-base sm:text-lg font-bold text-white">Cole o link da loja ou categoria</h2>
          <p className="text-[11px] sm:text-xs text-slate-400 mt-1">As categorias aparecem depois do mapeamento — nada vem pré-selecionado.</p>
          <form
            className="mt-3 flex flex-col sm:flex-row gap-2"
            onSubmit={(e) => { e.preventDefault(); setActiveStep(1); setLeftTab("setup"); setStep1Mode("custom"); handleDiscoverStructure(); }}
          >
            <label className="sr-only" htmlFor="hero_url_field">URL do catálogo ou e-commerce para raspar</label>
            <input
              id="hero_url_field"
              type="text"
              inputMode="url"
              autoComplete="url"
              value={config.baseUrl && !config.baseUrl.startsWith("[") ? config.baseUrl : ""}
              onChange={(e) => { setConfig({ ...config, baseUrl: e.target.value }); setSelectedCategories([]); }}
              placeholder="Cole o link completo de qualquer site ou categoria..."
              className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded-lg px-3 py-3 text-sm font-mono text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500 transition-all"
            />
            <button
              type="submit"
              disabled={discovering || !config.baseUrl || config.baseUrl.trim() === "" || config.baseUrl.startsWith("[")}
              className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white px-5 py-3 rounded-lg text-sm font-bold flex items-center justify-center gap-1.5 transition whitespace-nowrap cursor-pointer"
            >
              {discovering ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
              <span>Mapear IA</span>
            </button>
          </form>
        </section>

        {/* Interactive Stepper Workflow Progression */}
        <div className="col-span-full bg-slate-900 border border-slate-800 p-4 rounded-xl flex flex-col md:flex-row items-center justify-between gap-5 shadow-lg select-none">
          <div className="flex items-center gap-3">
            <div className="hidden sm:block bg-emerald-500/10 p-2.5 rounded-xl border border-emerald-500/20 text-emerald-400">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-white">Fluxo de Extração Inteligente</h3>
                <span className="bg-emerald-500/10 text-emerald-400 text-[9px] font-mono font-medium px-1.5 py-0.5 rounded border border-emerald-500/15">SISTEMA ATIVO</span>
              </div>
              <p className="text-[11px] text-slate-450 leading-relaxed mt-0.5">
                Utilize as etapas guiadas abaixo para mapear e raspar catálogos de ponta a ponta sem complicação.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 w-full md:w-auto overflow-x-auto pb-1 md:pb-0 scrollbar-none">
            {/* Step 1 Chip */}
            <button
              onClick={() => {
                setActiveStep(1);
                setLeftTab("setup");
              }}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all border ${
                activeStep === 1
                  ? "bg-emerald-600 border-emerald-500 text-white shadow shadow-emerald-500/10"
                  : "bg-slate-950 border-slate-850 text-slate-400 hover:text-slate-350"
              }`}
            >
              <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold ${
                activeStep === 1 ? "bg-white text-emerald-600" : "bg-slate-800 text-slate-500"
              }`}>1</span>
              Mapear Categorias
            </button>

            <span className="text-slate-705 text-xs font-mono hidden md:inline">&rarr;</span>

            {/* Step 2 Chip */}
            <button
              onClick={() => {
                setActiveStep(2);
                setLeftTab("ai");
              }}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all border ${
                activeStep === 2
                  ? "bg-amber-500 border-amber-400 text-slate-950 shadow shadow-amber-500/10"
                  : "bg-slate-950 border-slate-850 text-slate-450 hover:text-slate-350"
              }`}
            >
              <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold ${
                activeStep === 2 ? "bg-slate-950 text-amber-500" : "bg-slate-800 text-slate-500"
              }`}>2</span>
              Refinar Seletores IA
            </button>

            <span className="text-slate-705 text-xs font-mono hidden md:inline">&rarr;</span>

            {/* Step 3 Chip */}
            <button
              onClick={() => {
                setActiveStep(3);
                setLeftTab("setup");
                // Focus/scroll logic is simple
              }}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all border ${
                activeStep === 3
                  ? "bg-cyan-600 border-cyan-500 text-white shadow shadow-cyan-550/10"
                  : "bg-slate-950 border-slate-850 text-slate-450 hover:text-slate-350"
              }`}
            >
              <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold ${
                activeStep === 3 ? "bg-white text-cyan-600" : "bg-slate-800 text-slate-500"
              }`}>3</span>
              Extrair e Baixar
            </button>
          </div>
        </div>

        {/* Left Control Panel Column (takes 5 columns layout) */}
        <section className="col-span-full lg:col-span-5 flex flex-col gap-6">
          
          {/* Custom Tabs selector for setup and active AI adaptive helpers */}
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-1 flex">
            <button
              onClick={() => setLeftTab("setup")}
              className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 px-3 text-xs font-semibold rounded-lg transition-all ${
                leftTab === "setup"
                  ? "bg-slate-800 text-emerald-400 shadow-md"
                  : "text-slate-400 hover:text-white"
              }`}
              id="setup_tab_button"
            >
              <Sliders className="w-4 h-4" />
              Configurar Extração
            </button>
            <button
              onClick={() => setLeftTab("ai")}
              className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 px-3 text-xs font-semibold rounded-lg transition-all ${
                leftTab === "ai"
                  ? "bg-slate-800 text-amber-400 shadow-md"
                  : "text-slate-400 hover:text-white"
              }`}
              id="ai_tab_button"
            >
              <Sparkles className="w-4 h-4" />
              Adaptador de Seletores (Gemini)
            </button>
          </div>

          {leftTab === "setup" ? (
            <div className="flex flex-col gap-4">
              {/* STAGE 1: URL/Site Choice & Category Mappings Accordion Card */}
              <div className={`bg-slate-900 border rounded-xl p-5 shadow-xl transition-all ${
                activeStep === 1 
                  ? "border-emerald-500/80 ring-1 ring-emerald-500/10" 
                  : "border-slate-800/80 opacity-75 hover:opacity-95"
              }`}>
                {/* Accordion header with edit action */}
                <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-4">
                  <div className="flex items-center gap-2">
                    <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
                      activeStep === 1 ? "bg-emerald-500 text-slate-950" : "bg-slate-800 text-slate-400"
                    }`}>1</span>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">Etapa 1: Endereço & Categoria</h3>
                  </div>
                  {activeStep !== 1 && (
                    <button 
                      type="button"
                      onClick={() => setActiveStep(1)}
                      className="text-[10px] text-emerald-400 hover:text-emerald-300 font-bold transition flex items-center gap-1 cursor-pointer"
                    >
                      Alterar link &larr;
                    </button>
                  )}
                </div>

                {activeStep === 1 ? (
                  <div className="flex flex-col gap-4 animate-feed-in bg-slate-900">
                    <p className="text-[11px] text-slate-400 leading-relaxed bg-slate-950 p-2.5 rounded border border-slate-850">
                      Cole o link de uma loja ou categoria. As categorias aparecem depois do mapeamento desse link — nada vem pré-selecionado.
                    </p>

                    {/* Segmented Controls for Mode selection (Choosers vs Manual inputs) */}
                    <div className="bg-slate-950 border border-slate-850 rounded-lg p-1 flex items-center justify-between">
                      <button
                        type="button"
                        onClick={() => setStep1Mode("preset")}
                        className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-3 text-[10.5px] font-bold rounded-md transition-all cursor-pointer ${
                          step1Mode === "preset"
                            ? "bg-slate-850 text-emerald-400 shadow-md border-b border-emerald-500/30"
                            : "text-slate-400 hover:text-white"
                        }`}
                        id="preset_tab_trigger"
                      >
                        <Sliders className="w-3.5 h-3.5" />
                        Categorias do Link
                      </button>
                      <button
                        type="button"
                        onClick={() => setStep1Mode("custom")}
                        className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-3 text-[10.5px] font-bold rounded-md transition-all cursor-pointer ${
                          step1Mode === "custom"
                            ? "bg-slate-850 text-emerald-400 shadow-md border-b border-emerald-500/30"
                            : "text-slate-400 hover:text-white"
                        }`}
                        id="custom_tab_trigger"
                      >
                        <Search className="w-3.5 h-3.5" />
                        Digitar Link / Mapear IA
                      </button>
                    </div>

                    <div className="flex flex-col gap-3 min-h-[175px]">
                      {step1Mode === "preset" ? (
                        <div className="flex flex-col gap-2.5 animate-feed-in">
                          {/* Search / Filter block */}
                          <div className="relative w-full">
                            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
                            <input
                              type="text"
                              value={categorySearch}
                              onChange={(e) => setCategorySearch(e.target.value)}
                              placeholder="Pesquisar nas categorias encontradas..."
                              className="w-full bg-slate-950 border border-slate-850 rounded-lg pl-9 pr-3 py-1.5 text-xs text-white placeholder-slate-600 focus:outline-none focus:ring-1 focus:ring-emerald-500 transition-all font-medium"
                              id="category_search_field"
                            />
                            {categorySearch && (
                              <button
                                type="button"
                                onClick={() => setCategorySearch("")}
                                className="absolute right-3 top-2 text-slate-500 hover:text-slate-350 text-xs font-bold cursor-pointer"
                              >
                                Limpar
                              </button>
                            )}
                          </div>

                          {/* Quick selection utils */}
                          <div className="flex items-center justify-between text-[10px] text-slate-500 bg-slate-950/40 px-1 py-0.5 rounded">
                            <span>{availableCategories.filter(c => c.label.toLowerCase().includes(categorySearch.toLowerCase())).length} disponíveis</span>
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={handleSelectAllCategories}
                                className="text-emerald-400 hover:text-emerald-300 font-bold cursor-pointer"
                              >
                                Marcar Todas
                              </button>
                              <span className="text-slate-800">|</span>
                              <button
                                type="button"
                                onClick={handleClearCategories}
                                className="text-rose-450 hover:text-rose-400 font-bold cursor-pointer"
                              >
                                Limpar Todas
                              </button>
                            </div>
                          </div>

                          {/* Beautiful scrolling categories grid */}
                          <div className="flex flex-wrap gap-1 mt-1 max-h-48 overflow-y-auto pr-1 scrollbar-thin scrollbar-thumb-slate-800 bg-slate-950/20 p-2 rounded-lg border border-slate-850/30">
                            {availableCategories.length === 0 && (
                              <p className="text-[11px] text-slate-400 leading-relaxed p-1">Nenhuma categoria ainda. Volte para “Digitar Link / Mapear IA”, cole um link e mapeie — as categorias daquele site aparecem aqui.</p>
                            )}
                            {availableCategories
                              .filter(c => c.label.toLowerCase().includes(categorySearch.toLowerCase()))
                              .map((p, idx) => {
                                const isSelected = selectedCategories.includes(p.url);
                                return (
                                  <button
                                    key={idx}
                                    type="button"
                                    onClick={() => handleToggleCategory(p.url)}
                                    className={`px-2.5 py-1.5 text-[10px] rounded transition-all text-left flex items-center gap-1.5 cursor-pointer border ${
                                      isSelected
                                        ? "bg-emerald-500/10 border-emerald-500/80 text-emerald-400 font-bold shadow-sm"
                                        : "bg-slate-850 hover:bg-slate-800 text-slate-300 border-slate-850"
                                    }`}
                                  >
                                    <span className={`w-1 h-1 rounded-full ${isSelected ? "bg-emerald-400 animate-pulse" : "bg-slate-600"}`} />
                                    {p.label}
                                  </button>
                                );
                              })}
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-col gap-3 animate-feed-in">
                          {/* URL Direct Custom input */}
                          <div className="flex flex-col gap-1.5">
                            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wide">URL do Catálogo ou E-commerce para Raspar</label>
                            <div className="flex gap-2">
                              <input
                                type="text"
                                value={config.baseUrl && !config.baseUrl.startsWith("[") ? config.baseUrl : ""}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setConfig({ ...config, baseUrl: val });
                                  setSelectedCategories([]);
                                }}
                                placeholder="Cole o link completo de qualquer site ou categoria..."
                                className="flex-1 bg-slate-850 border border-slate-800 rounded-lg px-3 py-2 text-xs font-mono text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 transition-all"
                                id="target_url_field"
                              />
                              <button
                                type="button"
                                onClick={handleDiscoverStructure}
                                disabled={discovering || !config.baseUrl || config.baseUrl.trim() === "" || config.baseUrl.startsWith("[")}
                                className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition whitespace-nowrap cursor-pointer"
                                title="Mapear site completo e descobrir categorias e seletores via IA"
                              >
                                {discovering ? (
                                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Search className="w-3.5 h-3.5" />
                                )}
                                <span>Mapear IA</span>
                              </button>
                            </div>
                          </div>

                          {availableCategories && availableCategories.length > 0 && (
                            <div className="bg-slate-950/60 p-3 rounded-lg border border-slate-850 flex flex-col gap-2 mt-1">
                              <div className="flex items-center justify-between">
                                <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wide">
                                  Categorias encontradas neste link:
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setStep1Mode("preset")}
                                  className="text-[9px] text-emerald-450 hover:text-emerald-400 font-bold transition flex items-center gap-1 cursor-pointer"
                                >
                                  Usar Selecionador Avançado &rarr;
                                </button>
                              </div>
                              <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto pr-1">
                                {availableCategories.slice(0, 10).map((c, idx) => {
                                  const isSelected = config.baseUrl === c.url || selectedCategories.includes(c.url);
                                  return (
                                    <button
                                      key={idx}
                                      type="button"
                                      onClick={() => {
                                        setConfig(prev => ({ ...prev, baseUrl: c.url }));
                                        setSelectedCategories([c.url]);
                                      }}
                                      className={`px-2 py-1 text-[9px] rounded border transition-all cursor-pointer ${
                                        isSelected
                                          ? "bg-emerald-500/10 border-emerald-500/80 text-emerald-400 font-bold shadow-sm"
                                          : "bg-slate-900 border-slate-800 text-slate-400 hover:border-slate-700 hover:text-slate-300"
                                      }`}
                                    >
                                      {c.label}
                                    </button>
                                  );
                                })}
                                {availableCategories.length > 10 && (
                                  <button
                                    type="button"
                                    onClick={() => setStep1Mode("preset")}
                                    className="px-2 py-1 text-[9px] rounded border border-dashed border-slate-700 text-slate-500 hover:text-white hover:border-slate-500 transition-all font-bold cursor-pointer"
                                  >
                                    +{availableCategories.length - 10} mais...
                                  </button>
                                )}
                              </div>
                            </div>
                          )}

                          {/* Saved suggestions cache log */}
                          {savedSites.length > 0 && (
                            <div className="flex flex-col gap-1.5 mt-1 bg-slate-950/60 p-2.5 rounded border border-slate-850/40">
                              <div className="flex items-center justify-between">
                                <span className="text-[9px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                                  <BookOpen className="w-3 h-3 text-emerald-400" /> Suas sugestões salvas
                                </span>
                                <button type="button" onClick={clearSavedSites} className="text-[9px] text-rose-400 hover:text-rose-300 font-bold cursor-pointer">Limpar</button>
                              </div>
                              <div className="flex flex-wrap gap-1.5 mt-0.5 max-h-24 overflow-y-auto pr-1">
                                {savedSites.map((site, sIdx) => {
                                  const isCurrent = config.baseUrl === site;
                                  return (
                                    <span key={sIdx} className="inline-flex items-center gap-0.5">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setConfig(c => ({ ...c, baseUrl: site }));
                                        setSelectedCategories([]);
                                        setStep1Mode("custom");
                                      }}
                                      className={`px-2 py-1 rounded text-[10px] truncate max-w-[170px] transition-all cursor-pointer border ${
                                        isCurrent 
                                          ? "bg-emerald-500/10 border-emerald-500/40 text-emerald-400 font-semibold" 
                                          : "bg-slate-850 hover:bg-slate-800 text-slate-400 border-slate-800"
                                      }`}
                                      title={`Usar este link sugerido: ${site}`}
                                    >
                                      {site.replace(/^https?:\/\/(www\.)?/, "")}
                                    </button>
                                    <button type="button" onClick={() => removeSavedSite(site)} title="Remover esta sugestão" className="text-slate-500 hover:text-rose-400 text-[11px] font-bold px-0.5 cursor-pointer">×</button>
                                    </span>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Summary indicator */}
                      {selectedCategories.length > 0 && (
                        <div className="bg-slate-950/40 border border-slate-850/30 p-2 rounded text-[10px] text-slate-300 font-mono mt-1 flex items-center justify-between">
                          <span>Categoria(s) Ativa(s):</span>
                          <span className="text-emerald-400 font-semibold">{selectedCategories.length} selecionada(s)</span>
                        </div>
                      )}

                      {/* Proceed to selectors button */}
                      <button
                        type="button"
                        onClick={() => setActiveStep(2)}
                        className="mt-1 bg-slate-800 hover:bg-slate-750 text-slate-200 text-xs py-2 px-3 rounded-lg font-bold flex items-center justify-center gap-1 transition cursor-pointer border border-slate-750"
                      >
                        Continuar para Etapa 2 (Seletores) &rarr;
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="text-[11px] text-slate-400 font-mono py-1 flex items-center justify-between">
                    <span className="truncate max-w-[240px] text-slate-300 font-medium">
                      Site: {config.baseUrl || "Não selecionado"}
                    </span>
                    {selectedCategories.length > 1 && (
                      <span className="bg-amber-500/10 text-amber-400 text-[10px] px-2 py-0.5 rounded font-bold border border-amber-550/10 shrink-0">
                        {selectedCategories.length} categorias
                      </span>
                    )}
                  </div>
                )}

                {/* Discovery feedback states */}
                {activeStep === 1 && (discoveredPlatform || discoveryError || discoveredExplanation) && (
                  <div className="bg-slate-950 p-3 rounded-lg border border-slate-850 text-[11px] mt-3 animate-feed-in flex flex-col gap-1.5">
                    {discoveredPlatform && (
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400">Plataforma Detectada:</span>
                        <span className="bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold">
                          {discoveredPlatform}
                        </span>
                      </div>
                    )}
                    {discoveredExplanation && (
                      <p className="text-slate-300 leading-normal">{discoveredExplanation}</p>
                    )}
                    {discoveryError && (
                      <p className="text-rose-400 font-medium leading-normal flex items-center gap-1">
                        <AlertCircle className="w-3 h-3 text-rose-500 shrink-0" />
                        {discoveryError}
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* STAGE 2: Selector Definitions Accordion Card */}
              <div className={`bg-slate-900 border rounded-xl p-5 shadow-xl transition-all ${
                activeStep === 2 
                  ? "border-amber-500/80 ring-1 ring-amber-500/10" 
                  : "border-slate-800/80 opacity-75 hover:opacity-95"
              }`}>
                <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-4">
                  <div className="flex items-center gap-2">
                    <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
                      activeStep === 2 ? "bg-amber-500 text-slate-950" : "bg-slate-800 text-slate-400"
                    }`}>2</span>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">Etapa 2: Seletores de Produtos</h3>
                  </div>
                  {activeStep !== 2 && (
                    <button 
                      type="button"
                      onClick={() => setActiveStep(2)}
                      className="text-[10px] text-amber-400 hover:text-amber-300 font-bold transition flex items-center gap-1 cursor-pointer"
                    >
                      Ajustar seletores &larr;
                    </button>
                  )}
                </div>

                {activeStep === 2 ? (
                  <div className="flex flex-col gap-4 animate-feed-in">
                    <p className="text-[11px] text-slate-450 leading-relaxed bg-slate-950 p-2.5 rounded border border-slate-850">
                      Utilize esta etapa para dar maior precisão à raspagem. Deixe em branco se desejar que a <strong className="text-emerald-400">Inteligência Artificial</strong> detecte de forma 100% autônoma!
                    </p>

                    {/* Advanced css selectors */}
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-semibold text-slate-400 flex items-center gap-1">
                          <Code className="w-3.5 h-3.5 text-amber-400" /> Seletor CSS Personalizado
                        </label>
                        <span className="text-[10px] text-slate-600 font-mono">Opcional</span>
                      </div>
                      <input
                        type="text"
                        value={config.seletorManual}
                        onChange={(e) => setConfig({ ...config, seletorManual: e.target.value })}
                        placeholder="Ex: img.product-img (Evita poluição de outros elementos)"
                        className="w-full bg-slate-850 border border-slate-800 rounded-lg px-3 py-2 text-xs font-mono text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 transition-all"
                        id="target_css_field"
                      />
                    </div>

                    {/* Force Smart AI Extraction */}
                    <button
                      type="button"
                      onClick={() => setUseSmartAI(!useSmartAI)}
                      className={`w-full p-2.5 rounded-lg border text-left transition-all cursor-pointer flex items-center justify-between ${
                        useSmartAI
                          ? "bg-amber-500/10 border-amber-500/40 text-amber-300"
                          : "bg-slate-850 hover:bg-slate-800 border-slate-800 text-slate-400"
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <Sparkles className={`w-3.5 h-3.5 ${useSmartAI ? "text-amber-400 animate-pulse" : "text-slate-500"}`} />
                        <div className="flex flex-col">
                          <span className="text-[11px] font-bold">Extração por IA (Gemini Smart Mode)</span>
                          <span className="text-[9px] text-slate-550">Ideal para plataformas sob demanda complexas</span>
                        </div>
                      </div>
                      <div className={`w-3.5 h-3.5 rounded border flex items-center justify-center ${useSmartAI ? "border-amber-400 bg-amber-500 text-slate-950" : "border-slate-700"}`}>
                        {useSmartAI && <Check className="w-3 h-3 stroke-[3]" />}
                      </div>
                    </button>

                    {/* Profundidade da Captura Selector */}
                    <div className="flex flex-col gap-2 p-3 bg-slate-950/60 rounded-lg border border-slate-850">
                      <div className="flex items-center justify-between">
                        <label className="text-[11px] font-bold text-slate-300 flex items-center gap-1.5 uppercase tracking-wide">
                          <Sliders className="w-3.5 h-3.5 text-emerald-400" />
                          <span>Profundidade de Varredura</span>
                        </label>
                        <span className="text-xs font-bold text-emerald-400 bg-emerald-500/15 px-2 py-0.5 rounded-full font-mono font-bold">
                          {config.maxPages || 5} {(config.maxPages || 5) === 1 ? 'Página' : 'Páginas'}
                        </span>
                      </div>
                      
                      <div className="flex items-center gap-3">
                        <input
                          type="range"
                          min="1"
                          max="15"
                          value={config.maxPages || 5}
                          onChange={(e) => setConfig({ ...config, maxPages: Number(e.target.value) })}
                          className="flex-1 h-1 bg-slate-800 rounded-lg appearance-none cursor-pointer accent-emerald-500"
                        />
                      </div>

                      <div className="text-[10px] leading-relaxed">
                        {(config.maxPages || 5) <= 6 ? (
                          <span className="text-emerald-400 font-medium">
                            ⚡ Recomendado: Rápido e com parada automática ao concluir os itens.
                          </span>
                        ) : (
                          <span className="text-amber-400 font-medium">
                            ⚠ Varredura Profunda: Coleta mais páginas até o limite seguro do servidor (15 páginas / 300 itens).
                          </span>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setActiveStep(3)}
                      className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs py-2 px-3 rounded-lg font-bold flex items-center justify-center gap-1 transition cursor-pointer"
                    >
                      Confirmar e Prosseguir (Etapa 3) &rarr;
                    </button>
                  </div>
                ) : (
                  <div className="text-[11px] text-slate-400 font-mono py-1 flex items-center justify-between">
                    <span className="truncate max-w-[240px]">
                      Seletor: {config.seletorManual ? `"${config.seletorManual}"` : "Detecção Automática"}
                    </span>
                    <span className="text-[11px] font-semibold text-slate-500">
                      {useSmartAI ? "IA Gemini ligado" : "Padrão"}
                    </span>
                  </div>
                )}
              </div>

              {/* STAGE 3: Run / Execution Accordion Card */}
              <div className={`bg-slate-900 border rounded-xl p-5 shadow-xl transition-all ${
                activeStep === 3 
                  ? "border-cyan-500/80 ring-1 ring-cyan-500/10" 
                  : "border-slate-800/80 opacity-75 hover:opacity-95"
              }`}>
                <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-4">
                  <div className="flex items-center gap-2">
                    <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
                      activeStep === 3 ? "bg-cyan-500 text-slate-950" : "bg-slate-800 text-slate-400"
                    }`}>3</span>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">Etapa 3: Coleta Real em Lote</h3>
                  </div>
                </div>

                {activeStep === 3 ? (
                  <div className="flex flex-col gap-4 animate-feed-in">
                    <div className="flex flex-col gap-2 bg-slate-950 p-4 rounded-lg border border-emerald-500/10">
                      <div className="flex items-center gap-2 text-xs text-emerald-400 font-semibold">
                        <Check className="w-4 h-4 stroke-[3]" />
                        <span>Crawler Recursivo Ativo</span>
                      </div>
                      <p className="text-[11px] text-slate-400 leading-normal">
                        O extrator varrerá a URL ou categorias informadas com deduplicação automática e limites seguros de páginas e itens.
                      </p>
                    </div>

                    <button
                      onClick={handleStartScrape}
                      disabled={scraping}
                      className="w-full bg-emerald-600 hover:bg-emerald-500 active:scale-98 disabled:opacity-50 text-white font-bold py-3 px-4 rounded-xl text-xs flex items-center justify-center gap-2 transition shadow-lg shadow-emerald-500/10 hover:shadow-emerald-500/15 cursor-pointer"
                      id="execute_scraping_button"
                    >
                      {scraping ? (
                        <>
                          <RefreshCw className="w-4 h-4 animate-spin text-white" />
                          Varrendo catálogo de produtos...
                        </>
                      ) : (
                        <>
                          <Play className="w-4 h-4 fill-current text-white" />
                          Iniciar Captura Direta no Site
                        </>
                      )}
                    </button>
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-550 italic leading-relaxed">
                    Conclua as etapas 1 e 2 para habilitar a rotina de varredura profunda no servidor.
                  </p>
                )}
              </div>
            </div>
          ) : (
            <AICustomizer
              onSuggestSelectors={(selectorsString) => {
                // Remove formatting brackets
                const cleaned = selectorsString.replace(/[\[\]']/g, "").trim();
                const firstSelector = cleaned.split(",")[0]?.trim();
                setConfig({ ...config, seletorManual: firstSelector || cleaned });
                setLeftTab("setup");
              }}
              currentUrl={config.baseUrl}
            />
          )}

          {/* Core instruction panel detail */}
          <div className="bg-slate-900/50 border border-slate-850 rounded-xl p-4 flex gap-3 text-xs leading-relaxed max-w-full">
            <Info className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold text-slate-200 block mb-1">Como Funciona o Scraper Real?</span>
              <p className="text-slate-400 text-[11px]">
                Nossa infraestrutura executa uma rotina de carregamento segura no servidor. Ela captura o conteúdo, ignora bloqueios de anúncios e monta um banco em tempo real das imagens e custos dos produtos para exibição na galeria lateral.
              </p>
            </div>
          </div>
        </section>

        {/* Right Gallery Workspace Column (takes 7 columns) */}
        <section className="col-span-full lg:col-span-7 flex flex-col gap-4">
          
          {/* Header of scraped assets center */}
          <div className="bg-slate-900/70 border border-slate-850 p-4 rounded-xl flex flex-col sm:flex-row items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse"></span>
                Console de Resultados da Extração
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Selecione as mídias desejadas para descarregar em massa.
              </p>
            </div>

            {/* Total Counters */}
            <div className="flex gap-2 font-mono text-[11px]">
              <div className="bg-slate-950 px-2.5 py-1 rounded border border-slate-800 text-slate-400">
                Coletados: <span className="text-emerald-400 font-bold">{products.length}</span>
              </div>
              <div className="bg-slate-950 px-2.5 py-1 rounded border border-slate-800 text-slate-400">
                Selecionados: <span className="text-cyan-400 font-bold">{selectedUrls.length}</span>
              </div>
            </div>
          </div>

          {/* Quick Filter actions and formats batch download */}
          {products.length > 0 && (
            <div className="bg-slate-900 border border-slate-850 rounded-xl p-4 flex flex-col sm:flex-row justify-between items-center gap-3">
              
              {/* Local Realtime Filter */}
              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder="Pesquisar itens salvos..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="bg-slate-950 border border-slate-800 rounded-lg pl-9 pr-3 py-1.5 text-xs w-full text-slate-200 focus:outline-none focus:ring-1 focus:ring-emerald-500 font-mono"
                  id="results_search_input"
                />
              </div>

              {/* Batch Action Bundlers */}
              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-end">
                <button
                  onClick={toggleSelectAll}
                  className="text-[11px] bg-slate-850 hover:bg-slate-800 border border-slate-800 px-3 py-1.5 rounded-lg text-slate-300 font-semibold transition"
                  id="toggle_select_all"
                >
                  {selectedUrls.length === products.length ? "Desmarcar Todos" : "Selecionar Todos"}
                </button>
                
                {/* Download Zip */}
                <button
                  onClick={handleDownloadZip}
                  disabled={selectedUrls.length === 0 || downloadingZip}
                  className="text-[11px] bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white font-bold py-1.5 px-3 rounded-lg flex items-center gap-1 transition"
                  id="btn_download_zip"
                >
                  {downloadingZip ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  Imagens (ZIP)
                </button>

                {/* Export excel sheet */}
                <button
                  onClick={handleExportCSV}
                  disabled={selectedUrls.length === 0}
                  className="text-[11px] bg-slate-850 hover:bg-slate-850/80 disabled:opacity-45 text-slate-300 font-semibold py-1.5 px-3 rounded-lg flex items-center gap-1 border border-slate-800 transition"
                  id="btn_export_csv"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
                  Planilha (CSV)
                </button>

                {/* Export JSON catalogs */}
                <button
                  onClick={handleExportJSON}
                  disabled={selectedUrls.length === 0}
                  className="text-[11px] bg-slate-850 hover:bg-slate-850/80 disabled:opacity-45 text-slate-300 font-semibold py-1.5 px-3 rounded-lg flex items-center gap-1 border border-slate-800 transition"
                  id="btn_export_json"
                >
                  <Code className="w-3.5 h-3.5 text-cyan-400" />
                  JSON
                </button>
              </div>
            </div>
          )}

          {/* Dynamic error display */}
          {scrapingError && (
            <div className="bg-rose-500/10 border border-rose-500/20 text-rose-400 p-4 rounded-xl flex gap-3 text-xs leading-relaxed">
              <AlertCircle className="w-5 h-5 shrink-0 text-rose-400" />
              <div>
                <span className="font-semibold block mb-0.5">Falha no Processamento da URL:</span>
                <p className="text-rose-300">{scrapingError}</p>
                <div className="mt-2 text-[11px] text-rose-400/80">
                  Dica: Se a URL possui estruturas ou classes complexas, tente usar a aba <strong className="text-amber-400">Adaptador de Seletores</strong> para extrair as regras através da IA.
                </div>
              </div>
            </div>
          )}

          {/* Active Product Cards Gallery Grid */}
          <div className="bg-slate-900 border border-slate-850 rounded-2xl p-5 min-h-[460px] flex flex-col justify-between">
            {scraping ? (
              <div className="flex-1 flex flex-col items-center justify-center py-20 text-slate-400">
                <RefreshCw className="w-10 h-10 animate-spin text-emerald-400 mb-4" />
                <div className="font-semibold text-white text-sm">Carregando Site de Destino...</div>
                <p className="text-xs text-slate-500 mt-1 max-w-sm text-center leading-relaxed">
                  Contornando CORS, baixando o código fonte, varrendo as tags HTML e coletando preços/links de imagens. Por favor, aguarde alguns segundos.
                </p>
              </div>
            ) : filteredProducts.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center py-20 text-center">
                <ImageIcon className="w-12 h-12 text-slate-800 mb-3 animate-pulse" />
                <span className="text-sm font-semibold text-slate-400 block">Nenhum produto exibido</span>
                <p className="text-xs text-slate-500 max-w-xs leading-relaxed mt-1">
                  Insira o link de uma categoria e clique em "Iniciar Captura Direta" no painel principal para popular e descarregar suas mídias.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                {filteredProducts.map((p, idx) => {
                  const productKey = getProductKey(p);
                  const isSelected = selectedUrls.includes(productKey);
                  const showImage = isSafeHttpUrl(p.imageUrl) && !failedImages[productKey];
                  const safeSourceUrl = isSafeHttpUrl(p.siteUrl) ? p.siteUrl : undefined;
                  return (
                    <div 
                      key={`${productKey}-${idx}`}
                      onClick={() => toggleSelectProduct(productKey)}
                      className={`group relative overflow-hidden bg-slate-950 border rounded-xl hover:border-slate-700/80 transition-all shadow-md flex flex-col h-full cursor-pointer select-none ${
                        isSelected 
                          ? "ring-1 ring-emerald-500/80 border-emerald-500/60" 
                          : "border-slate-850"
                      }`}
                      id={`product_card_${idx}`}
                    >
                      {/* Checkbox overlay button */}
                      <button
                        type="button"
                        className={`absolute top-2 left-2 z-10 p-1.5 rounded-lg transition-all ${
                          isSelected 
                            ? "bg-emerald-500 text-slate-950" 
                            : "bg-slate-900/80 text-slate-400 hover:text-white"
                        }`}
                      >
                        {isSelected ? (
                          <CheckSquare className="w-3.5 h-3.5 stroke-[3]" />
                        ) : (
                          <Square className="w-3.5 h-3.5" />
                        )}
                      </button>

                      {/* Image Frame Container */}
                      <div className="h-44 w-full bg-slate-900 flex items-center justify-center p-3 overflow-hidden relative">
                        {showImage ? (
                          <img 
                            src={p.imageUrl} 
                            alt={p.name}
                            referrerPolicy="no-referrer"
                            onError={() => setFailedImages(prev => ({ ...prev, [productKey]: true }))}
                            className="h-full w-full object-contain group-hover:scale-105 transition-transform duration-300"
                          />
                        ) : (
                          <div className="flex flex-col items-center justify-center text-slate-605 gap-1.5 dial-item-icon">
                            <ImageIcon className="w-7 h-7 text-slate-700" />
                            <span className="text-[10px] text-slate-500 font-medium">Sem Imagem</span>
                          </div>
                        )}
                        <div className="absolute bottom-0 inset-x-0 h-10 bg-gradient-to-t from-slate-950/85 to-transparent flex items-end p-2 opacity-0 group-hover:opacity-100 transition-opacity">
                          <span className="text-[9px] text-slate-300 font-mono truncate w-full">
                            Produto verificado
                          </span>
                        </div>
                      </div>

                      {/* Info and detail box */}
                      <div className="p-3.5 flex flex-col justify-between flex-1 gap-2 border-t border-slate-900">
                        <div className="flex flex-col gap-1">
                          {/* Price Tag badge */}
                          <span className="text-emerald-400 font-bold text-xs font-mono bg-emerald-500/5 border border-emerald-500/10 px-1.5 py-0.5 rounded self-start mt-0.5">
                            {p.price}
                          </span>
                          <span className="text-[11px] font-semibold text-slate-200 line-clamp-2 mt-1 leading-snug group-hover:text-white transition">
                            {p.name}
                          </span>
                        </div>

                        {/* Card level standalone triggers */}
                        <div className="flex items-center justify-between border-t border-slate-900 pt-2 text-[10px] text-slate-500 font-mono">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              copyToClipboard(`${p.name} - ${p.price}\nLink: ${p.imageUrl}`, idx);
                            }}
                            className="hover:text-emerald-400 flex items-center gap-1 py-1 px-1.5 rounded hover:bg-slate-900 transition-colors"
                          >
                            {copiedIndex === idx ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-400" />
                                <span className="text-emerald-400">Copiado!</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                <span>Copiar</span>
                              </>
                            )}
                          </button>

                          {safeSourceUrl && (
                            <a
                              href={safeSourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="hover:text-cyan-400 flex items-center gap-1 py-1 px-1.5 rounded hover:bg-slate-900 transition-colors"
                            >
                              <ExternalLink className="w-3 h-3" />
                              <span>Abrir Fonte</span>
                            </a>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Bottom Status metadata */}
            {!scraping && products.length > 0 && (
              <div className="text-[10px] text-slate-500 text-center font-mono border-t border-slate-900 mt-6 pt-3 flex flex-col sm:flex-row items-center justify-between gap-2">
                <span>Visualizando {filteredProducts.length} de {products.length} itens extraídos</span>
                <span className="flex items-center gap-1"><ShieldAlert className="w-3 h-3 text-emerald-500" /> Coleta executada no servidor com validação de links e deduplicação</span>
              </div>
            )}
          </div>
        </section>
      </main>

      {/* Footer Design Line */}
      <footer className="bg-slate-950 border-t border-slate-900 py-6 mt-12 text-center text-xs text-slate-500">
        <div className="max-w-7xl mx-auto px-6 flex flex-col sm:flex-row items-center justify-between gap-4">
          <span>Web Scraper Generator — Extrator Universal de Catálogos E-commerce</span>
          <span>Portfólio Público &bull; © {new Date().getFullYear()}</span>
        </div>
      </footer>
    </div>
  );
}
