import React, { useState } from "react";
import { GroundingMetadata } from "../types";
import { Sparkles, ArrowRight, Loader2, Code, FileText, CheckCircle2, Clipboard, RefreshCw, AlertCircle, HelpCircle } from "lucide-react";

interface AICustomizerProps {
  onSuggestSelectors: (selectors: string) => void;
  currentUrl: string;
}

export default function AICustomizer({ onSuggestSelectors, currentUrl }: AICustomizerProps) {
  const [htmlChunk, setHtmlChunk] = useState("");
  const [customRules, setCustomRules] = useState("");
  const [siteUrl, setSiteUrl] = useState(currentUrl);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adaptation, setAdaptation] = useState<GroundingMetadata | null>(null);
  const [copied, setCopied] = useState(false);

  const handleAdapt = async () => {
    if (!htmlChunk.trim() && !customRules.trim() && !siteUrl.trim()) {
      setError("Por favor, preencha pelo menos um dos campos (HTML, Regras ou URL) para analisar.");
      return;
    }

    setLoading(true);
    setError(null);
    setAdaptation(null);

    try {
      const res = await fetch("/api/gemini/adapt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          htmlChunk,
          customRules,
          siteUrl,
        }),
      });

      let data: any = {};
      const contentType = res.headers.get("content-type");
      if (contentType && contentType.includes("application/json")) {
        data = await res.json();
      } else {
        const text = await res.text();
        throw new Error(`Erro no servidor (${res.status}): ${text.substring(0, 150)}`);
      }

      if (!res.ok) {
        throw new Error(data.error || "Ocorreu um erro desconhecido no servidor.");
      }

      setAdaptation(data);
    } catch (err: any) {
      console.warn(err);
      setError(err.message || "Erro de rede ao conectar-se à IA. Garanta que configurou a chave GEMINI_API_KEY.");
    } finally {
      setLoading(false);
    }
  };

  const applyCustomSelectors = () => {
    if (adaptation) {
      onSuggestSelectors(adaptation.pythonSelectorsArray || "");
    }
  };

  // Preset snippets to quickly play with
  const loadPresetHtml = (presetType: "sample" | "generic") => {
    if (presetType === "sample") {
      setHtmlChunk(`<article class="efa-product-card">
  <a href="/produto/produto-exemplo">
    <img
      alt="Produto Exemplo 100ml"
      src="https://exemplo.com.br/imagens/produto-exemplo.webp"
      class="h-full w-full object-contain"
    />
    <h3 class="efa-product-card-title">Produto Exemplo 100ml</h3>
    <span class="efa-product-card-price-standard">R$ 179,00</span>
  </a>
</article>`);
      setCustomRules("Extrair nome, preço e imagem principal de cada card de produto");
      setSiteUrl("https://exemplo.com.br");
    } else {
      setHtmlChunk(`<li class="col-xs-6 col-sm-4 col-md-3 col-lg-3">
  <article class="product_pod">
    <div class="image_container">
      <a href="catalogue/a-light-in-the-attic_1000/index.html">
        <img src="media/cache/2c/da/2cdad67c44b002e7ead010a4c2d25713.jpg" alt="A Light in the Attic" class="thumbnail"/>
      </a>
    </div>
    <p class="price_color">£51.77</p>
  </article>
</li>`);
      setCustomRules("Adaptar para raspar livros com preços incluídos no nome do arquivo");
      setSiteUrl("https://books.toscrape.com");
    }
  };

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-xl flex flex-col gap-5 text-slate-200">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800 pb-3">
        <div className="flex items-center gap-2">
          <Sparkles className="w-5 h-5 text-amber-400" />
          <h2 className="text-sm font-semibold tracking-wide uppercase text-slate-100">
            Adaptador Inteligente de Seletores (Gemini)
          </h2>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => loadPresetHtml("sample")}
            className="text-[10px] bg-slate-800 hover:bg-slate-750 px-2 py-1 rounded text-slate-400 font-medium transition"
          >
            Carregar HTML Exemplo
          </button>
          <button
            onClick={() => loadPresetHtml("generic")}
            className="text-[10px] bg-slate-800 hover:bg-slate-755 px-2 py-1 rounded text-slate-400 font-medium transition"
          >
            Carregar Outro HTML
          </button>
        </div>
      </div>

      <p className="text-xs text-slate-400 leading-relaxed max-w-2xl">
        Quer raspar as fotos de outro e-commerce ou o design do site atual mudou? Cole abaixo um pedaço do código HTML que envolve a imagem do produto e suas regras. O Gemini gerará os seletores ideais para atualizar seu script.
      </p>

      {error && (
        <div className="bg-rose-500/10 border border-rose-500/20 text-rose-350 p-4 rounded-lg flex flex-col gap-2.5 text-xs">
          <div className="flex gap-2.5 items-start">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <div className="flex-1">
              <span className="font-semibold text-rose-400 block mb-1">Erro de IA / Conexão:</span>
              <p className="leading-relaxed">{error}</p>
            </div>
          </div>
          
          {(error.includes("vazada") || error.includes("bloqueada") || error.toLowerCase().includes("leaked") || error.toLowerCase().includes("key")) && (
            <div className="mt-2.5 pt-3 border-t border-rose-500/15 text-[11px] text-slate-350 bg-slate-950/40 p-3 rounded-md animate-fade-in">
              <span className="font-bold text-amber-400 block mb-1.5 uppercase tracking-wide text-[10px]">
                🛡️ Como corrigir sua chave de API do Gemini:
              </span>
              <ol className="list-decimal pl-4 space-y-1.5 leading-relaxed">
                <li>
                  Acesse o painel do <a href="https://aistudio.google.com/" target="_blank" rel="noreferrer" className="text-emerald-400 hover:underline font-semibold inline-flex items-center gap-0.5">Google AI Studio <span className="text-[9px]">↗</span></a>.
                </li>
                <li>
                  Clique em <strong className="text-white">"Get API key"</strong> e gere uma chave de API inédita e exclusiva para uso privado.
                </li>
                <li>
                  No painel lateral esquerdo deste construtor, abra a aba <strong className="text-white font-medium">Settings (Configurações)</strong>.
                </li>
                <li>
                  Localize a seção <strong className="text-white font-medium">Secrets / Chaves de API</strong>, e atualize o valor do item <code className="bg-slate-900 border border-slate-800 text-amber-400 px-1 py-0.5 rounded font-mono">GEMINI_API_KEY</code> com a nova chave.
                </li>
                <li>
                  Tente novamente após salvar a chave de API!
                </li>
              </ol>
            </div>
          )}

          {(error.toLowerCase().includes("crédito") || error.toLowerCase().includes("esgotado") || error.toLowerCase().includes("depleted") || error.toLowerCase().includes("exhausted")) && (
            <div className="mt-2.5 pt-3 border-t border-rose-500/15 text-[11px] text-slate-350 bg-slate-950/40 p-3 rounded-md animate-fade-in">
              <span className="font-bold text-amber-400 block mb-1.5 uppercase tracking-wide text-[10px]">
                💳 Como resolver créditos esgotados de API do Gemini:
              </span>
              <ol className="list-decimal pl-4 space-y-1.5 leading-relaxed text-slate-300">
                <li>
                  Seus créditos de teste foram esgotados. Acesse o <a href="https://aistudio.google.com/projects" target="_blank" rel="noreferrer" className="text-emerald-400 hover:underline font-semibold inline-flex items-center gap-0.5 font-mono">Google AI Studio Projects <span className="text-[9px]">↗</span></a> para gerenciar seu projeto.
                </li>
                <li>
                  Considere adicionar fundos para recarga de saldo pré-pago em sua conta de faturamento do Google Cloud / AI Studio.
                </li>
                <li>
                  Alternativamente, você pode criar uma nova chave de API em uma conta do Google diferente do Google Workspace / Gmail pessoal para obter novos créditos de cota sandbox gratuitos!
                </li>
                <li>
                  Insira a nova chave gerada na aba <strong className="text-white font-medium">Settings (Configurações) &gt; Secrets</strong> deste projeto.
                </li>
              </ol>
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Input parameters panel */}
        <div className="flex flex-col gap-4 border-r border-slate-850 pr-0 lg:pr-4">
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-semibold text-slate-400">Pasta / URL do Novo E-commerce</label>
            <input
              type="text"
              value={siteUrl}
              onChange={(e) => setSiteUrl(e.target.value)}
              placeholder="Ex: https://loja-exemplo.com.br"
              className="bg-slate-850 border border-slate-850 rounded-lg px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-semibold text-slate-400 flex items-center gap-1">
              <Code className="w-3.5 h-3.5" /> Código HTML Real (Tag de Imagem/Container)
            </label>
            <textarea
              rows={5}
              value={htmlChunk}
              onChange={(e) => setHtmlChunk(e.target.value)}
              placeholder="Cole o elemento HTML do produto, por exemplo: <img src='https://...' alt='...' />"
              className="bg-slate-850 border border-slate-850 rounded-lg p-3 text-xs font-mono text-cyan-200 placeholder-slate-600 focus:outline-none focus:ring-1 focus:ring-emerald-500 resize-none h-32"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-semibold text-slate-400">Instruções de Raspagem Customizadas</label>
            <input
              type="text"
              value={customRules}
              onChange={(e) => setCustomRules(e.target.value)}
              placeholder="Ex: Excluir banners, adicionar preço no nome do arquivo."
              className="bg-slate-850 border border-slate-850 rounded-lg px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
            />
          </div>

          <button
            onClick={handleAdapt}
            disabled={loading}
            className="w-full bg-amber-600 hover:bg-amber-500 disabled:opacity-55 text-slate-950 font-bold py-2 px-4 rounded-lg text-xs flex items-center justify-center gap-2 transition cursor-pointer"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-slate-950" />
                Analisando com Gemini...
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4 fill-current text-slate-950" />
                Adaptar Seletores via IA
              </>
            )}
          </button>
        </div>

        {/* Output Adaptation recommendations details tab */}
        <div className="flex flex-col justify-between">
          {!adaptation ? (
            <div className="flex-1 flex flex-col items-center justify-center border-2 border-dashed border-slate-800 rounded-lg p-8 text-center text-slate-500">
              <Sparkles className="w-8 h-8 text-slate-700 animate-pulse mb-2" />
              <div className="text-xs font-semibold text-slate-400 mb-1">Aguardando Análise</div>
              <p className="text-[11px] max-w-xs text-slate-500 leading-relaxed">
                Insira o trecho de HTML do e-commerce alvo e rode a inteligência artificial para extrair os seletores automaticamente.
              </p>
            </div>
          ) : (
            <div className="flex-1 flex flex-col gap-4 bg-slate-950 rounded-lg border border-slate-850 p-4 leading-relaxed text-xs">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <span className="text-[10px] font-bold text-amber-400 uppercase tracking-widest flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" /> RECOMENDAÇÃO GERADA
                </span>
                <span className="text-[10px] text-slate-500 font-mono">Gemini-3.5-Flash</span>
              </div>

              {/* Strategy Explanation */}
              <div className="flex flex-col gap-1">
                <span className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider">Estratégia Recomendada:</span>
                <p className="text-slate-300 bg-slate-900 border border-slate-850 p-2.5 rounded leading-relaxed">
                  {adaptation.explanation}
                </p>
              </div>

              {/* Custom CSS Selectors Arrays */}
              <div className="flex flex-col gap-1.5">
                <span className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider">Seletores Detectados:</span>
                <div className="flex flex-wrap gap-1.5">
                  {adaptation.adaptedSelectors.map((sel, sIdx) => (
                    <span key={sIdx} className="bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 font-mono text-[10px] px-2 py-0.5 rounded">
                      {sel}
                    </span>
                  ))}
                </div>
              </div>

              {/* Attributes Mapping */}
              <div className="grid grid-cols-2 gap-2 text-[11px] border-t border-slate-850 pt-2.5">
                <div className="bg-slate-900 border border-slate-850 p-2 rounded">
                  <span className="text-[10px] text-slate-500 font-semibold block uppercase">Origem do Nome:</span>
                  <span className="text-white font-mono">{adaptation.recommendedAttributes?.altSource || "None"}</span>
                </div>
                <div className="bg-slate-900 border border-slate-850 p-2 rounded">
                  <span className="text-[10px] text-slate-500 font-semibold block uppercase">Origem da Imagem:</span>
                  <span className="text-white font-mono">{adaptation.recommendedAttributes?.imgSource || "None"}</span>
                </div>
              </div>

              {/* Apply parameters back */}
              <div className="border-t border-slate-850 pt-3 flex gap-2">
                <button
                  onClick={applyCustomSelectors}
                  className="flex-1 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold py-2 px-3 rounded text-[11px] flex items-center justify-center gap-1.5 transition"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Aplicar Seletor no Scraper
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
