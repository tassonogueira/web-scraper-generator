import React, { useState } from "react";
import { FileKey, FileData } from "../types";
import { FileCode, FileText, Check, Copy, Download, BookOpen, Sparkles } from "lucide-react";

interface CodeWorkspaceProps {
  files: Record<FileKey, string>;
  onSaveConfig?: () => void;
}

export default function CodeWorkspace({ files }: CodeWorkspaceProps) {
  const [activeFile, setActiveFile] = useState<FileKey>("scraper_produtos.py");
  const [copied, setCopied] = useState(false);

  const fileData: Record<FileKey, { label: string; language: string; icon: any }> = {
    "scraper_produtos.py": { label: "scraper_produtos.py", language: "python", icon: FileCode },
    "requirements.txt": { label: "requirements.txt", language: "text", icon: FileText },
    "README.md": { label: "README.md", language: "markdown", icon: BookOpen },
  };

  const currentContent = files[activeFile] || "";

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(currentContent);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error("Falha ao copiar texto:", err);
    }
  };

  const handleDownload = () => {
    const blob = new Blob([currentContent], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = activeFile;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const ActiveIcon = fileData[activeFile].icon;

  return (
    <div className="flex flex-col bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-2xl h-full min-h-[500px]">
      {/* File Tab Selector Header */}
      <div className="flex items-center justify-between bg-slate-950 border-b border-slate-850 px-4 py-2">
        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none">
          {(Object.keys(fileData) as FileKey[]).map((key) => {
            const TabIcon = fileData[key].icon;
            const isActive = activeFile === key;
            return (
              <button
                key={key}
                onClick={() => setActiveFile(key)}
                className={`flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-md transition-all whitespace-nowrap ${
                  isActive
                    ? "bg-slate-850 text-emerald-400 border-b-2 border-emerald-500 shadow-inner"
                    : "text-slate-400 hover:text-slate-200 hover:bg-slate-900"
                }`}
              >
                <TabIcon className={`w-4 h-4 ${isActive ? "text-emerald-400" : "text-slate-500"}`} />
                {fileData[key].label}
              </button>
            );
          })}
        </div>

        {/* Quick action controls */}
        <div className="flex items-center gap-2">
          <button
            onClick={handleCopy}
            className="p-1.5 text-slate-400 hover:text-white bg-slate-850 hover:bg-slate-800 rounded transition"
            title="Copiar Código"
          >
            {copied ? (
              <span className="flex items-center gap-1 text-[11px] text-emerald-400 font-medium px-1.5">
                <Check className="w-3.5 h-3.5" /> Copiado!
              </span>
            ) : (
              <Copy className="w-4 h-4" />
            )}
          </button>
          <button
            onClick={handleDownload}
            className="p-1.5 text-slate-400 hover:text-white bg-slate-850 hover:bg-slate-800 rounded transition flex items-center gap-1.5 text-xs font-medium px-3"
            title="Baixar Arquivo"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Baixar</span>
          </button>
        </div>
      </div>

      {/* Code Editor Preview Pane */}
      <div className="flex-1 overflow-auto p-4 font-mono text-sm leading-relaxed text-slate-300 bg-slate-900/90 relative max-h-[600px] sm:max-h-[700px]">
        {/* Floating details banner */}
        <div className="absolute top-3 right-4 flex items-center gap-1.5 bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 px-2.5 py-1 rounded text-[10px] font-sans pointer-events-none select-none uppercase tracking-wide">
          <Sparkles className="w-3 h-3" /> Ready for Production
        </div>

        <pre className="overflow-x-auto text-xs whitespace-pre-wrap sm:whitespace-pre text-slate-300">
          <code>
            {currentContent.split("\n").map((line, idx) => (
              <div key={idx} className="flex hover:bg-slate-850/50 px-2 rounded -mx-2">
                <span className="w-8 shrink-0 text-slate-600 select-none text-right pr-3 font-light border-r border-slate-800 mr-3">
                  {idx + 1}
                </span>
                <span className="flex-1 text-slate-300">{line}</span>
              </div>
            ))}
          </code>
        </pre>
      </div>

      {/* Small metadata tag line */}
      <div className="bg-slate-950 border-t border-slate-850 px-4 py-2 text-[11px] text-slate-500 flex items-center justify-between font-mono">
        <span>Encoding: UTF-8</span>
        <span>Python 3.8+ Compatible</span>
        <span>Lines: {currentContent.split("\n").length}</span>
      </div>
    </div>
  );
}
