import React from "react";
import { ScraperConfig } from "../types";
import { Globe, Settings, Sliders, FolderClosed, Timer, ShieldAlert, Code, Terminal, FileCheck } from "lucide-react";

interface InteractiveConfiguratorProps {
  config: ScraperConfig;
  onChange: (updatedConfig: ScraperConfig) => void;
  onApplyPreset: (presetName: string) => void;
}

export default function InteractiveConfigurator({
  config,
  onChange,
  onApplyPreset,
}: InteractiveConfiguratorProps) {
  
  const handleUrlChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    onChange({ ...config, baseUrl: e.target.value });
  };

  const handleModoChange = (modo: "site" | "categoria") => {
    onChange({ ...config, modo });
  };

  const handleDestinoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    onChange({ ...config, destino: e.target.value });
  };

  const handleDelayChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    onChange({ ...config, delay: parseFloat(e.target.value) || 0.1 });
  };

  const handleTimeoutChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    onChange({ ...config, timeout: parseInt(e.target.value) || 15 });
  };

  const handleSeletorChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    onChange({ ...config, seletorManual: e.target.value });
  };

  const handleCheckboxChange = (field: "force" | "debug") => {
    onChange({ ...config, [field]: !config[field] });
  };

  // Build command preview for copyability
  const cmdPreview = `python scraper_produtos.py --modo ${config.modo} --url "${config.baseUrl}"${
    config.destino !== "./produtos_baixados" ? ` --destino "${config.destino}"` : ""
  }${config.delay !== 0.5 ? ` --delay ${config.delay}` : ""}${
    config.timeout !== 15 ? ` --timeout ${config.timeout}` : ""
  }${config.seletorManual ? ` --seletor "${config.seletorManual}"` : ""}${
    config.force ? " --force" : ""
  }${config.debug ? " --debug" : ""}`;

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-xl flex flex-col gap-6 text-slate-200">
      <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
        <Sliders className="w-5 h-5 text-emerald-400" />
        <h2 className="text-sm font-semibold tracking-wide uppercase text-slate-100">
          Painel de Configurações do Scraper
        </h2>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* URL Input */}
        <div className="flex flex-col gap-1.5 col-span-1 md:col-span-2">
          <label className="text-xs font-semibold text-slate-400">URL Alvo do Portal ou Categoria</label>
          <div className="relative">
            <input
              type="text"
              value={config.baseUrl}
              onChange={handleUrlChange}
              placeholder="https://exemplo-ecommerce.com.br"
              className="w-full bg-slate-850 border border-slate-850 rounded-lg px-3 py-2 text-xs font-mono text-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
              id="config_url_input"
            />
          </div>
        </div>

        {/* Mode Selector */}
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-semibold text-slate-400">Modo de Operação</label>
          <div className="grid grid-cols-2 gap-2 bg-slate-850 p-1 rounded-lg">
            <button
              onClick={() => handleModoChange("site")}
              className={`py-1.5 text-xs text-center rounded-md font-medium transition ${
                config.modo === "site"
                  ? "bg-emerald-500 text-white shadow-sm"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Site Completo
            </button>
            <button
              onClick={() => handleModoChange("categoria")}
              className={`py-1.5 text-xs text-center rounded-md font-medium transition ${
                config.modo === "categoria"
                  ? "bg-emerald-500 text-white shadow-sm"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Categoria Direta
            </button>
          </div>
        </div>

        {/* Destination Location */}
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-semibold text-slate-400 flex items-center gap-1">
            <FolderClosed className="w-3.5 h-3.5" /> Pasta de Destino
          </label>
          <input
            type="text"
            value={config.destino}
            onChange={handleDestinoChange}
            placeholder="./produtos_baixados"
            className="bg-slate-850 border border-slate-850 rounded-lg px-3 py-1.5 text-xs font-mono text-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
            id="config_destino_input"
          />
        </div>

        {/* Download Delay Speed */}
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-semibold text-slate-400 flex items-center gap-1 justify-between">
            <span className="flex items-center gap-1"><Timer className="w-3.5 h-3.5" /> Delay entre Downloads</span>
            <span className="text-emerald-400 font-mono text-[10px] bg-slate-800 px-1.5 py-0.5 rounded">{config.delay}s</span>
          </label>
          <input
            type="range"
            min="0"
            max="3"
            step="0.1"
            value={config.delay}
            onChange={handleDelayChange}
            className="w-full accent-emerald-500 cursor-pointer"
          />
        </div>

        {/* Network Connections Timeout */}
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-semibold text-slate-400 flex items-center gap-1 justify-between">
            <span>Conexão Timeout</span>
            <span className="text-emerald-400 font-mono text-[10px] bg-slate-800 px-1.5 py-0.5 rounded">{config.timeout}s</span>
          </label>
          <input
            type="range"
            min="5"
            max="60"
            step="5"
            value={config.timeout}
            onChange={handleTimeoutChange}
            className="w-full accent-emerald-500 cursor-pointer"
          />
        </div>

        {/* Override CSS selector */}
        <div className="flex flex-col gap-1.5 col-span-1 md:col-span-2">
          <label className="text-xs font-semibold text-slate-400 flex items-center gap-1">
            <Code className="w-4 h-4 text-slate-400" /> Sobrescrita Manual do Seletor CSS
          </label>
          <input
            type="text"
            value={config.seletorManual}
            onChange={handleSeletorChange}
            placeholder="Ex: div.class_img img (Deixe vazio para o modo de 3 camadas)"
            className="bg-slate-850 border border-slate-850 rounded-lg px-3 py-1.5 text-xs font-mono text-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
            id="config_seletor_manual_input"
          />
        </div>
      </div>

      {/* Binary checkboxes switches */}
      <div className="flex flex-col sm:flex-row gap-4 bg-slate-950 p-3 rounded-lg border border-slate-850">
        <label className="flex items-center gap-2 cursor-pointer select-none flex-1">
          <input
            type="checkbox"
            checked={config.force}
            onChange={() => handleCheckboxChange("force")}
            className="rounded border-slate-800 text-emerald-500 focus:ring-0 bg-slate-800 w-4 h-4 cursor-pointer"
          />
          <div className="flex flex-col">
            <span className="text-xs font-semibold text-slate-200">Forçar downloads</span>
            <span className="text-[10px] text-slate-500">Sobrescreve fotos locais já salvas</span>
          </div>
        </label>

        <label className="flex items-center gap-2 cursor-pointer select-none flex-1">
          <input
            type="checkbox"
            checked={config.debug}
            onChange={() => handleCheckboxChange("debug")}
            className="rounded border-slate-800 text-emerald-500 focus:ring-0 bg-slate-800 w-4 h-4 cursor-pointer"
          />
          <div className="flex flex-col">
            <span className="text-xs font-semibold text-slate-200">Verbosidade Debug</span>
            <span className="text-[10px] text-slate-500">Emite relatórios de rede no console</span>
          </div>
        </label>
      </div>

      {/* Run Command Preview */}
      <div className="flex flex-col gap-1.5 bg-slate-950 border border-slate-850 rounded-lg p-3">
        <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-widest flex items-center gap-1.5">
          <Terminal className="w-3.5 h-3.5" /> Linha de comando copy-paste para execução
        </span>
        <div className="flex items-center justify-between gap-2 overflow-x-auto">
          <code className="text-xs text-emerald-400 font-mono whitespace-nowrap scrollbar-none select-all">{cmdPreview}</code>
        </div>
      </div>
    </div>
  );
}
