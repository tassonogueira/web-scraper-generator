import React, { useState, useEffect, useRef } from "react";
import { ScraperConfig, ConsoleLogLine } from "../types";
import { Play, Square, RefreshCw, Terminal, CheckCircle2, ChevronRight, Check } from "lucide-react";

interface SimulatorConsoleProps {
  config: ScraperConfig;
}

export default function SimulatorConsole({ config }: SimulatorConsoleProps) {
  const [running, setRunning] = useState(false);
  const [logs, setLogs] = useState<ConsoleLogLine[]>([]);
  const [step, setStep] = useState<"idle" | "connecting" | "listing" | "waiting_user" | "downloading" | "completed">("idle");
  const [selectedIndices, setSelectedIndices] = useState<number[]>([]);
  const consoleEndRef = useRef<HTMLDivElement>(null);

  const categoriesList = [
    { name: "Categoria_A", path: "/categoria/categoria-a", totalPage: 1 },
    { name: "Categoria_B", path: "/categoria/categoria-b", totalPage: 1 },
    { name: "Categoria_C", path: "/categoria/categoria-c", totalPage: 1 },
  ];

  useEffect(() => {
    if (consoleEndRef.current) {
      consoleEndRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [logs]);

  const addLog = (text: string, type: ConsoleLogLine["type"] = "info", percentage?: number) => {
    setLogs((prev) => [...prev, { text, type, percentage }]);
  };

  const clearLogs = () => {
    setLogs([]);
    setStep("idle");
    setRunning(false);
  };

  const toggleCategorySelection = (idx: number) => {
    if (step !== "waiting_user") return;
    setSelectedIndices((prev) =>
      prev.includes(idx) ? prev.filter((i) => i !== idx) : [...prev, idx]
    );
  };

  const startSimulation = async () => {
    if (running) return;
    setRunning(true);
    setLogs([]);
    setStep("connecting");

    const host = new URL(config.baseUrl.startsWith("http") ? config.baseUrl : `https://${config.baseUrl}`).hostname;

    // Line running cmd
    addLog(`$ python scraper_produtos.py --modo ${config.modo} --url ${config.baseUrl}`, "code");
    await sleep(600);

    // Testing connection
    addLog(`🔍 Testando conexão com ${host}...`, "info");
    await sleep(800);
    setLogs((prev) => [
      ...prev.slice(0, -1),
      { text: `🔍 Testando conexão com ${host}... ✅ OK`, type: "success" },
    ]);
    await sleep(500);

    // Site Complete Mode Vs Direct Mode
    if (config.modo === "site") {
      addLog("🔍 Descobrindo categorias no site...", "info");
      await sleep(1000);
      addLog(`\n✅ Encontradas ${categoriesList.length} categorias de produtos:`, "title");
      
      categoriesList.forEach((cat, index) => {
        addLog(`  ${index + 1}. ${cat.name} → ${cat.path}`, "info");
      });
      addLog(`  ${categoriesList.length + 1}. [TODAS] - Baixar todas as categorias encontradas`, "info");

      await sleep(600);
      setStep("waiting_user");
      addLog("\nDigite os números desejados (ex: 1,3,6 ou 'todos'): ", "code");
    } else {
      // Direct Category Mode
      setStep("downloading");
      await runDownloads([{ name: "Categoria_Exclusiva", path: new URL(config.baseUrl).pathname, totalPage: 2 }]);
    }
  };

  const confirmCategoriesSelection = async () => {
    setStep("downloading");
    
    // Log user response
    const selectedText = selectedIndices.length === categoriesList.length ? "todos" : selectedIndices.join(",");
    setLogs((prev) => [...prev, { text: selectedText, type: "code" }]);

    await sleep(400);

    const categoriesToDownload = selectedIndices.map(i => categoriesList[i - 1]);
    await runDownloads(categoriesToDownload);
  };

  const runDownloads = async (categories: typeof categoriesList) => {
    addLog("\n📁 Preparando download de mídias:", "title");
    categories.forEach(cat => {
      addLog(`   - ${cat.name}: aguardando...`, "info");
    });

    await sleep(800);

    let logsSizeToClean = categories.length;

    let totalSaved = 0;
    let totalErrors = 0;

    for (let cIdx = 0; cIdx < categories.length; cIdx++) {
      const cat = categories[cIdx];
      // Update waiting list
      setLogs((prev) => {
        const next = [...prev];
        const updateIdx = next.length - categories.length + cIdx;
        if (next[updateIdx]) {
          next[updateIdx] = { text: `   - ${cat.name}: ativo...`, type: "warning" };
        }
        return next;
      });

      await sleep(500);

      // Scroll inside pages
      for (let page = 1; page <= cat.totalPage; page++) {
        addLog(`\n📄 Processando ${cat.name} (página ${page}/${cat.totalPage})...`, "title");
        await sleep(600);

        // Simulated products download progress bar
        const productsNum = page === 1 ? 15 : 12;
        for (let pIce = 0; pIce <= productsNum; pIce++) {
          const percent = Math.round((pIce / productsNum) * 100);
          const pName = `produto_item_${cat.name.toLowerCase()}_img_${page * 10 + pIce}`;
          
          if (pIce > 0) {
            // Edit previous log to show file
            setLogs(prev => {
              const clone = [...prev];
              // Last item update
              clone[clone.length - 1] = {
                text: `   ✅ ${pName}.webp`,
                type: "success"
              };
              return clone;
            });
            totalSaved++;
          }
          
          // Let's print progress log
          addLog(`Downloads da pág. ${page}: ${percent}%`, "progress", percent);
          await sleep(Math.max((config.delay * 80), 50));
          
          // Remove page progress logs to avoid spam
          setLogs(prev => prev.slice(0, -1));
        }
      }

      // Completed category download line
      setLogs((prev) => {
        const next = [...prev];
        const updateIdx = next.length - categories.length - (logsSizeToClean - 1) + cIdx;
        // Verify index is correct
        return next;
      });
      // Force status update indicator
      addLog(`   ✓ ${cat.name}: Concluído com sucesso.`, "success");
    }

    await sleep(800);
    setStep("completed");
    setRunning(false);

    // Final Report
    addLog("\n==================================================", "title");
    addLog("✅ DOWNLOAD CONCLUÍDO COM SUCESSO!", "success");
    addLog("==================================================", "title");
    addLog(`📊 Total de mídias novas salvas: ${totalSaved}`, "info");
    addLog(`📁 Pastas criadas reorganizadas: ${categories.length} categorias`, "info");
    addLog(`✅ Sucessos salvos: ${totalSaved}`, "success");
    addLog(`❌ Falhas de rede registradas: ${totalErrors} (ver download_errors.log)`, "error");
    addLog(`📄 Relatório consolidado de auditoria: ${config.destino}/download_report.json`, "info");
    addLog("==================================================", "title");
  };

  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  return (
    <div className="bg-slate-950 border border-slate-800 rounded-xl overflow-hidden shadow-2xl flex flex-col h-[520px]">
      {/* Console Top Header bar */}
      <div className="flex items-center justify-between px-4 py-2 bg-slate-900 border-b border-slate-800 shrink-0">
        <div className="flex items-center gap-2">
          <Terminal className="w-4 h-4 text-emerald-400" />
          <span className="text-xs font-mono font-semibold text-slate-300">Simulador de Execução Python</span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="w-2.5 h-2.5 rounded-full bg-red-500/80"></div>
          <div className="w-2.5 h-2.5 rounded-full bg-yellow-500/80"></div>
          <div className="w-2.5 h-2.5 rounded-full bg-green-500/80"></div>
        </div>
      </div>

      {/* Terminal View Output stream logs */}
      <div className="flex-1 overflow-auto p-4 font-mono text-xs text-slate-200 flex flex-col gap-1.5 select-text">
        {logs.length === 0 && (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-8 text-slate-500">
            <Terminal className="w-12 h-12 text-slate-700 mb-2 stroke-[1.5]" />
            <p className="font-semibold text-xs text-slate-400 mb-1">Pronto para Teste de Conexão</p>
            <p className="text-[11px] max-w-sm text-slate-500">
              Aperte o botão "Executar Simulação" abaixo para ver como o Scraper se comporta na linha de comando.
            </p>
          </div>
        )}

        {logs.map((log, idx) => {
          let textClass = "text-slate-300";
          if (log.type === "success") textClass = "text-emerald-400";
          if (log.type === "warning") textClass = "text-yellow-400";
          if (log.type === "error") textClass = "text-red-400";
          if (log.type === "code") textClass = "text-cyan-400 font-semibold";
          if (log.type === "title") textClass = "text-white font-bold tracking-wide";

          if (log.type === "progress") {
            return (
              <div key={idx} className="flex items-center gap-3 text-slate-400">
                <span className="shrink-0">{log.text}</span>
                <div className="flex-1 max-w-[200px] h-2 bg-slate-800 roundedoverflow-hidden">
                  <div
                    className="h-full bg-emerald-500 rounded transition-all duration-100"
                    style={{ width: `${log.percentage || 0}%` }}
                  ></div>
                </div>
              </div>
            );
          }

          return (
            <div key={idx} className={`${textClass} whitespace-pre-wrap lead-relaxed`}>
              {log.text}
            </div>
          );
        })}

        {/* Interactive Picker Section during terminal flow */}
        {step === "waiting_user" && (
          <div className="my-4 bg-slate-900 border border-slate-800 rounded-lg p-3 max-w-md self-start shrink-0">
            <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-widest mb-2.5">
              Console interativo: Escolha de categorias
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-3">
              {categoriesList.map((cat, i) => {
                const isSelected = selectedIndices.includes(i + 1);
                return (
                  <button
                    key={i}
                    onClick={() => toggleCategorySelection(i + 1)}
                    className={`flex items-center justify-between px-2.5 py-1.5 rounded border text-xs text-left transition ${
                      isSelected
                        ? "bg-emerald-500/10 border-emerald-500 text-emerald-400"
                        : "bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    <span className="truncate">{cat.name}</span>
                    <div className={`w-4 h-4 rounded-full flex items-center justify-center border ${
                      isSelected ? "border-emerald-500 bg-emerald-500/20" : "border-slate-800 bg-slate-950"
                    }`}>
                      {isSelected && <Check className="w-2.5 h-2.5 text-emerald-400" />}
                    </div>
                  </button>
                );
              })}
            </div>
            
            <button
              onClick={confirmCategoriesSelection}
              disabled={selectedIndices.length === 0}
              className="w-full bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold py-1.5 px-3 rounded text-xs flex items-center justify-center gap-1.5 transition"
            >
              <CheckCircle2 className="w-4 h-4" />
              Confirmar seleção e iniciar Download
            </button>
          </div>
        )}

        <div ref={consoleEndRef} />
      </div>

      {/* Control bar */}
      <div className="bg-slate-900 border-t border-slate-850 px-4 py-3 shrink-0 flex items-center justify-between gap-4">
        <div className="text-[11px] text-slate-500 flex items-center gap-2">
          <span>Status:</span>
          {step === "idle" && <span className="text-slate-400 font-bold uppercase">Aguardando</span>}
          {step === "connecting" && <span className="text-cyan-400 font-bold uppercase animate-pulse">Conectando</span>}
          {step === "listing" && <span className="text-yellow-400 font-bold uppercase animate-pulse">Varrendo</span>}
          {step === "waiting_user" && <span className="text-yellow-500 font-bold uppercase animate-pulse">Aguardando seleção</span>}
          {step === "downloading" && <span className="text-emerald-400 font-bold uppercase animate-pulse">Baixando</span>}
          {step === "completed" && <span className="text-emerald-500 font-bold uppercase">Finalizado</span>}
        </div>

        <div className="flex items-center gap-2">
          {logs.length > 0 && (
            <button
              onClick={clearLogs}
              className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-750 text-slate-300 font-medium text-xs flex items-center gap-1.5 transition"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Limpar Console
            </button>
          )}
          {step === "idle" ? (
            <button
              onClick={startSimulation}
              className="bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-xs px-4 py-1.5 rounded flex items-center gap-1.5 transition shadow"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              Executar Simulação
            </button>
          ) : (
            <button
              onClick={clearLogs}
              className="bg-red-600/20 text-red-400 border border-red-500/20 hover:bg-red-600/30 font-medium text-xs px-4 py-1.5 rounded flex items-center gap-1.5 transition"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              Abortar Siga
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
