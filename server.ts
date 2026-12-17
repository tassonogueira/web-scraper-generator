import express from "express";
import path from "path";
import fs from "fs";
import dns from "node:dns/promises";
import net from "node:net";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";
import dotenv from "dotenv";
import * as cheerio from "cheerio";
import AdmZip from "adm-zip";

// Inicializa variáveis de ambiente
dotenv.config();

// Prevent background crash on unhandled async promises or uncaught errors
process.on("uncaughtException", (err) => {
  console.error("[Anti-Crash] Uncaught Exception detectada:", err);
});

process.on("unhandledRejection", (reason, promise) => {
  console.error("[Anti-Crash] Unhandled Rejection detectada em:", promise, "motivo:", reason);
});

const app = express();
const PORT = 3000;

app.use(express.json({ limit: "2mb" }));

// Limites de segurança e estabilidade do servidor
const REQUEST_TIMEOUT_MS = 8000;
const MAX_REDIRECTS = 5;
const MAX_URLS_PER_RUN = 10;
const MAX_PAGES_LIMIT = 15;
const DEFAULT_MAX_PAGES = 5;
const MAX_ITEMS_LIMIT = 300;
const MAX_ZIP_ITEMS = 100;
const MAX_HTML_BYTES = 5 * 1024 * 1024; // 5MB
const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10MB

class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeUrlError";
  }
}

// Verifica se um endereço IP (IPv4 ou IPv6) pertence a faixa privada, loopback ou reservada
function isPrivateOrReservedIP(rawIp: string): boolean {
  let ip = rawIp.trim().toLowerCase();
  // Remove zone id (ex: fe80::1%eth0)
  const zoneIdx = ip.indexOf("%");
  if (zoneIdx !== -1) ip = ip.slice(0, zoneIdx);

  // Trata endereços IPv4 mapeados em IPv6 (ex: ::ffff:127.0.0.1 ou ::ffff:7f00:1)
  if (ip.startsWith("::ffff:")) {
    const rest = ip.slice(7);
    if (net.isIPv4(rest)) {
      ip = rest;
    } else if (/^[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(rest)) {
      const [hiStr, loStr] = rest.split(":");
      const hi = parseInt(hiStr, 16);
      const lo = parseInt(loStr, 16);
      ip = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    }
  }

  if (net.isIPv4(ip)) {
    const parts = ip.split(".").map((p) => parseInt(p, 10));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b, c] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
    if (a === 127) return true; // 127.0.0.0/8 (loopback)
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
    if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
    if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
    if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
    if (a >= 224) return true; // 224.0.0.0/4 multicast & 240.0.0.0/4 reserved/broadcast
    return false;
  }

  if (net.isIPv6(ip)) {
    const normalized = ip.replace(/^\[|\]$/g, "");
    if (
      normalized === "::" ||
      normalized === "::1" ||
      normalized === "0:0:0:0:0:0:0:0" ||
      normalized === "0:0:0:0:0:0:0:1"
    ) {
      return true;
    }
    const firstHextetStr = normalized.split(":")[0] || "0";
    const firstHextet = parseInt(firstHextetStr, 16);
    if (!Number.isNaN(firstHextet)) {
      if ((firstHextet & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
      if ((firstHextet & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
      if ((firstHextet & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    }
    if (normalized.startsWith("64:ff9b:") || normalized.startsWith("100:")) {
      return true;
    }
    return false;
  }

  return true;
}

// Valida que uma URL aponta apenas para endereço público HTTP/HTTPS (proteção SSRF)
async function validatePublicHttpUrl(rawUrl: string): Promise<URL> {
  if (!rawUrl || typeof rawUrl !== "string") {
    throw new UnsafeUrlError("URL inválida ou vazia.");
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new UnsafeUrlError("Formato de URL inválido.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new UnsafeUrlError("Apenas protocolos HTTP e HTTPS são permitidos.");
  }

  if (parsed.username || parsed.password) {
    throw new UnsafeUrlError("Credenciais embutidas na URL não são permitidas.");
  }

  if (parsed.port && !["80", "443", "8080", "8443"].includes(parsed.port)) {
    throw new UnsafeUrlError("Porta não permitida para coleta externa.");
  }

  const host = parsed.hostname.replace(/\.$/, "").replace(/^\[|\]$/g, "").toLowerCase();
  if (!host) {
    throw new UnsafeUrlError("Hostname ausente na URL.");
  }

  const blockedHosts = new Set([
    "localhost",
    "localhost.localdomain",
    "metadata",
    "metadata.google.internal",
    "host.docker.internal",
    "ip6-localhost",
    "ip6-loopback",
  ]);
  if (
    blockedHosts.has(host) ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localdomain")
  ) {
    throw new UnsafeUrlError("Acesso bloqueado a endereços locais ou internos.");
  }

  if (net.isIP(host) !== 0) {
    if (isPrivateOrReservedIP(host)) {
      throw new UnsafeUrlError("Acesso bloqueado a endereços IP privados ou reservados.");
    }
    return parsed;
  }

  if (!host.includes(".")) {
    throw new UnsafeUrlError("Hostname inválido ou restrito à rede local.");
  }

  let records: { address: string; family: number }[];
  try {
    records = await dns.lookup(host, { all: true });
  } catch {
    throw new UnsafeUrlError(`Não foi possível resolver o domínio público "${host}".`);
  }

  if (!records || records.length === 0) {
    throw new UnsafeUrlError(`Domínio "${host}" sem registros DNS válidos.`);
  }

  for (const rec of records) {
    if (isPrivateOrReservedIP(rec.address)) {
      throw new UnsafeUrlError("Acesso bloqueado: o domínio aponta para um endereço IP privado ou reservado.");
    }
  }

  return parsed;
}

// Helper para ler arquivos locais do Workspace de forma síncrona/segura
function obterConteudoArquivo(nome: string): string {
  try {
    const filePath = path.join(process.cwd(), nome);
    if (fs.existsSync(filePath)) {
      return fs.readFileSync(filePath, "utf-8");
    }
  } catch (err) {
    console.error(`Erro ao ler arquivo ${nome}:`, err);
  }
  return "";
}

// Helper to perform HTTP fetches with a strict timeout to prevent backend hanging
async function fetchWithTimeout(url: string, options: RequestInit = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    clearTimeout(id);
    return response;
  } catch (error) {
    clearTimeout(id);
    throw error;
  }
}

// Fetch seguro contra SSRF: valida URL inicial e TODOS os redirects manualmente antes de segui-los
async function safeFetch(
  rawUrl: string,
  options: RequestInit = {},
  timeoutMs = REQUEST_TIMEOUT_MS,
  maxRedirects = MAX_REDIRECTS
): Promise<{ response: Response; finalUrl: string }> {
  let currentUrl = rawUrl;
  let currentOptions: RequestInit = { ...options };

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const validatedUrl = await validatePublicHttpUrl(currentUrl);
    const response = await fetchWithTimeout(
      validatedUrl.href,
      { ...currentOptions, redirect: "manual" },
      timeoutMs
    );

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) {
        return { response, finalUrl: validatedUrl.href };
      }
      response.body?.cancel().catch(() => {});

      let nextUrl: string;
      try {
        nextUrl = new URL(location, validatedUrl.href).href;
      } catch {
        throw new UnsafeUrlError("Redirecionamento para URL inválida bloqueado.");
      }

      if (response.status === 301 || response.status === 302 || response.status === 303) {
        if (currentOptions.method && currentOptions.method.toUpperCase() !== "GET" && currentOptions.method.toUpperCase() !== "HEAD") {
          currentOptions = { ...currentOptions, method: "GET", body: undefined };
        }
      }

      currentUrl = nextUrl;
      continue;
    }

    return { response, finalUrl: validatedUrl.href };
  }

  throw new UnsafeUrlError("Limite máximo de redirecionamentos excedido.");
}

async function readResponseBufferLimited(response: Response, maxBytes: number): Promise<Buffer> {
  const contentLength = Number(response.headers.get("content-length") || 0);
  if (contentLength > maxBytes) {
    response.body?.cancel().catch(() => {});
    throw new Error(`Conteúdo excede o limite de ${(maxBytes / (1024 * 1024)).toFixed(1)}MB.`);
  }
  const arrayBuffer = await response.arrayBuffer();
  if (arrayBuffer.byteLength > maxBytes) {
    throw new Error(`Conteúdo excede o limite de ${(maxBytes / (1024 * 1024)).toFixed(1)}MB.`);
  }
  return Buffer.from(arrayBuffer);
}

async function readResponseTextLimited(response: Response, maxBytes = MAX_HTML_BYTES): Promise<string> {
  const buf = await readResponseBufferLimited(response, maxBytes);
  return buf.toString("utf-8");
}

// Helper para normalizar e desembrulhar URLs de imagem (Next.js /_next/image, /api/image, relativas, etc.)
function normalizarImageUrl(imgUrl: string, baseUrl: string): string {
  if (!imgUrl) return "";
  let trimmed = imgUrl.trim();
  if (!trimmed || /^data:|^javascript:|^blob:/i.test(trimmed)) return "";

  const resolveAbsolute = (candidate: string, base: string): string => {
    if (/^https?:\/\//i.test(candidate)) return candidate;
    if (candidate.startsWith("//")) return "https:" + candidate;
    try {
      return new URL(candidate, base).href;
    } catch {
      return "";
    }
  };

  let current = resolveAbsolute(trimmed, baseUrl);
  if (!current) return "";

  // Desembrulha proxies Next.js (ex: /_next/image?url=... ou /api/image?url=...) até 3 níveis
  for (let depth = 0; depth < 3; depth++) {
    try {
      const parsed = new URL(current);
      const isImageProxy =
        parsed.pathname.includes("/_next/image") ||
        parsed.pathname.includes("/api/image") ||
        parsed.pathname.includes("/_ipx/");
      if (isImageProxy) {
        const innerUrl = parsed.searchParams.get("url") || parsed.searchParams.get("src");
        if (innerUrl) {
          const resolvedInner = resolveAbsolute(innerUrl, parsed.origin);
          if (resolvedInner && /^https?:\/\//i.test(resolvedInner)) {
            current = resolvedInner;
            continue;
          }
        }
      }
      break;
    } catch {
      break;
    }
  }

  return /^https?:\/\//i.test(current) ? current : "";
}

// -----------------------------------------------------------------------------
// Endpoints da API
// -----------------------------------------------------------------------------

// Retorna o status da API
app.get("/api/health", (req, res) => {
  res.json({ status: "ok" });
});

// Fornece o conteúdo dos arquivos gerados para o frontend exibir/baixar
app.get("/api/files", (req, res) => {
  const scraper = obterConteudoArquivo("scraper_produtos.py");
  const requirements = obterConteudoArquivo("requirements.txt");
  const readme = obterConteudoArquivo("README.md");

  res.json({
    scraperInstalled: !!scraper,
    files: {
      "scraper_produtos.py": scraper,
      "requirements.txt": requirements,
      "README.md": readme,
    },
  });
});

// Endpoint com integração com a API Gemini para personalizar ou adaptar o Scraper
app.post("/api/gemini/adapt", async (req, res) => {
  const { htmlChunk, customRules, siteUrl } = req.body;
  try {

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(400).json({
        error: "GEMINI_API_KEY não configurada. Configure-a no menu Configurações > Secrets.",
      });
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });

    const systemInstruction = `Você é um engenheiro de software sênior especialista em Web Scraping e Python.
Sua missão é ajudar o usuário a extrair produtos de e-commerce analisando trechos de HTML ou requisitos descritos.
Você deve responder em formato JSON estrito, contendo orientações precisas, novos seletores CSS e trechos Python para atualizar no script original.`;

    const prompt = `Adaptar o Scraper Universal de produtos para um novo comportamento ou site:
URL ou Domínio Alvo: ${siteUrl || "Não informado"}
Requisitos ou regras adicionais informadas pelo usuário: "${customRules || "Nenhuma regra extra"}"

Trecho de HTML fornecido pelo usuário (onde estão as imagens, títulos ou links de produtos):
\`\`\`html
${htmlChunk || "Não informado"}
\`\`\`

Gere sua resposta no formato JSON com os seguintes campos:
{
  "explanation": "Uma explicação curta e clara em português de como esse e-commerce/seção funciona e como adaptamos os seletores",
  "adaptedSelectors": [
    "Lista de seletores CSS adequados para cobrir essa marcação",
    "ex: 'div.product-card img'",
    "ex: 'img[class*=\"thumbnail\"]'"
  ],
  "customScriptSnippet": "Código Python customizado ou funções de extração que substituam o comportamento atual para casos especiais",
  "recommendedAttributes": {
    "altSource": "De onde veio o título (ex: atributo alt, tag h2)",
    "imgSource": "De onde veio a URL (ex: atributo src, data-src, srcset)"
  },
  "pythonSelectorsArray": "['seletor1', 'seletor2', ...]"
}`;

    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: prompt,
      config: {
        systemInstruction,
        responseMimeType: "application/json",
      },
    });

    const text = response.text || "{}";
    const data = JSON.parse(text.trim());
    res.json(data);
  } catch (error: any) {
    const errMsg = String(error.message || error || "");
    const isExhausted = errMsg.includes("prepayment credits") || errMsg.includes("credits are depleted") || errMsg.includes("RESOURCE_EXHAUSTED");
    const isLeaked = errMsg.includes("leaked") || errMsg.includes("Please use another API key");
    const isInvalid = errMsg.includes("API_KEY_INVALID") || errMsg.includes("invalid key") || errMsg.includes("expired") || errMsg.includes("renew the API key");

    const shortErr = isExhausted 
      ? "RESOURCE_EXHAUSTED (Créditos Pré-pagos Esgotados no Google AI Studio)" 
      : isLeaked 
        ? "API Key detectada como vazada pelo Google" 
        : isInvalid 
          ? "API Key inválida/expirada" 
          : errMsg.substring(0, 160);

    console.warn("[Adapt Endpoint] Erro na integração com Gemini (tratado com fallback de contingência heurístico local):", shortErr);

    // Default heuristics values
    let sampleExplanation = "Análise heurística de fallback ativada localmente devido a indisponibilidade ou limitação da API Gemini.";
    let sampleSelectors: string[] = ["img", ".product-card img", "div[class*='product'] img"];
    let sampleAltSource = "alt";
    let sampleImgSource = "src";
    let samplePythonArray = "['img', '.product-card img']";

    try {
      const $ = cheerio.load(htmlChunk || "");
      const foundImg = $('img').first();
      if (foundImg.length > 0) {
        const imgClass = foundImg.attr('class') || "";
        const idName = foundImg.attr('id') || "";
        
        sampleSelectors = [];
        if (imgClass) {
          const classes = imgClass.split(/\s+/).filter(c => c.trim().length > 0);
          classes.forEach(c => {
            if (!c.includes(':') && !c.includes('[') && c.length > 2) { // avoid tailwind responsive tags or tiny elements
              sampleSelectors.push(`img.${c}`);
              sampleSelectors.push(`.${c}`);
            }
          });
        }
        if (idName) {
          sampleSelectors.push(`#${idName}`);
          sampleSelectors.push(`img#${idName}`);
        }
        
        // General semantic guesses
        sampleSelectors.push("img");
        sampleSelectors.push(".product img");
        sampleSelectors.push(".product-card img");
        sampleSelectors.push("[class*='product'] img");
        sampleSelectors.push("[class*='card'] img");

        // Limit size and keep unique
        sampleSelectors = Array.from(new Set(sampleSelectors)).filter(Boolean).slice(0, 5);

        if (foundImg.attr('data-src')) {
          sampleImgSource = "data-src";
        } else if (foundImg.attr('data-lazy-src')) {
          sampleImgSource = "data-lazy-src";
        } else if (foundImg.attr('data-original')) {
          sampleImgSource = "data-original";
        }

        if (!foundImg.attr('alt')) {
          sampleAltSource = "text / Heading";
        }
      }

      sampleExplanation = `Análise Heurística Ativada: Inspecionamos a hierarquia e as classes do elemento enviado para gerar uma recomendação precisa de seletores locais da estrutura de "${siteUrl || 'E-commerce'}".`;
      samplePythonArray = JSON.stringify(sampleSelectors);

    } catch (parseErr) {
      console.warn("[Adapt Heuristic] Falha ao analisar HTML enviado:", parseErr);
    }

    let friendlyMessage = "Ocorreu um erro ao processar o seu pedido com a inteligência artificial.";
    if (isLeaked) {
      friendlyMessage = "Chave de API do Gemini bloqueada por segurança (Vazada): A chave configurada foi detectada pelo Google como exposta publicamente e desativada. Crie uma nova chave secreta e substitua-a.";
    } else if (isExhausted) {
      friendlyMessage = "Créditos Pré-pagos Esgotados no Google AI Studio: O saldo da sua chave de API parceira foi inteiramente consumido ou seu projeto necessita de recarga no painel de faturamento. (A Heurística de Fallback local foi acionada para manter o app operacional!)";
    } else if (isInvalid) {
      friendlyMessage = "Chave de API do Gemini expirada ou inválida. Crie uma nova chave de API no Google AI Studio e atualize-a no menu Settings > Secrets.";
    }

    // Return status 200 with full support structure, warning the user gracefully
    res.json({
      explanation: `${sampleExplanation}\n\n⚠️ Nota do Sistema: ${friendlyMessage}`,
      adaptedSelectors: sampleSelectors,
      customScriptSnippet: `# Comportamento adaptado via Heurística de Fallback local para ${siteUrl || 'site customizado'}\n# API Gemini indisponível no momento: ${friendlyMessage}\n\ndef extrair_produtos_customizado(html):\n    # Seletor local computado\n    # Seletores sugeridos: ${sampleSelectors.join(', ')}\n    return []`,
      recommendedAttributes: {
        altSource: sampleAltSource,
        imgSource: sampleImgSource
      },
      pythonSelectorsArray: samplePythonArray,
      apiWarning: friendlyMessage
    });
  }
});

// Dynamic Intelligent Product Extractor utilizing Gemini 3.5 Flash
async function extrairProdutosComIA(html: string, currentUrl: string): Promise<any[]> {
  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      console.warn("[AI Extractor] Chave de API GEMINI_API_KEY não está configurada no servidor.");
      return [];
    }

    console.log(`[AI Extractor] Iniciando extração inteligente com IA para URL: ${currentUrl}`);
    
    // Clean and reduce the HTML page weight to protect tokens and enhance speed
    const $ = cheerio.load(html);
    $('script, style, svg, iframe, noscript, footer, header, nav, select, button, form, link, meta').remove();
    
    let cleanText = $('body').html() || $.html();
    // Compact double spaces and limit to first 90KB
    cleanText = cleanText.replace(/\s+/g, ' ').trim().substring(0, 90000);

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const systemInstruction = `Você é um agente raspador de dados especialista em e-commerce, catálogos e comparadores de produtos.
Sua tarefa é analisar o HTML simplificado recebido e extrair uma lista de produtos/itens catalogados ou comparados na tela de forma estruturada.
Apenas extraia produtos reais com nome/marca, preço e uma imagem associada. Limite vertical de até 40 produtos.`;

    const prompt = `Analise o seguinte HTML da URL (${currentUrl}) e extraia todos os produtos que estão sendo exibidos, listados, detalhados ou comparados (como em tabelas de especificações, vitrines, etc.).
Para cada produto/modelo, extraia exatamente os seguintes campos de dados:
- name: O título completo do produto ou modelo (ex: "iPhone 15 Pro Max", "Perfume Lattafa Yara", etc.).
- imageUrl: A URL absoluta da imagem principal deste produto. Se a URL no HTML for relativa (ex: "/assets/img.jpg"), junte-a ao domínio da URL informada para torná-la absoluta.
- price: O preço correto exibido (ex: "R$ 7.299,00", "A partir de R$ 3.499", etc.), ou coloque "Preço sob consulta" se não houver um preço.
- siteUrl: A URL direta do produto se houver, ou retorne a própria URL informada: "${currentUrl}".

Sua resposta DEVE ser um JSON no formato estrito abaixo (não diga nada fora do JSON):
{
  "products": [
    { "name": "Nome do Produto", "imageUrl": "URL Absoluta da Imagem", "price": "Preço Detetado", "siteUrl": "Link" }
  ]
}`;

    const geminiRes = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: [
        { text: prompt },
        { text: `Aqui está o código HTML compilado da página:\n${cleanText}` }
      ],
      config: {
        systemInstruction,
        responseMimeType: "application/json",
      },
    });

    const textResponse = geminiRes.text || "{}";
    const dataObj = JSON.parse(textResponse.trim());
    if (dataObj && dataObj.products && Array.isArray(dataObj.products)) {
      console.log(`[AI Extractor] EXTRAÇÃO CONCLUÍDA: IA extraiu com sucesso ${dataObj.products.length} produtos.`);
      return dataObj.products;
    }
  } catch (err: any) {
    let cleanMsg = err.message || String(err);
    if (cleanMsg.includes("RESOURCE_EXHAUSTED") || cleanMsg.includes("credits are depleted") || cleanMsg.includes("prepayment credits")) {
      cleanMsg = "Créditos esgotados no Google AI Studio (recarregue o saldo para usar a IA).";
    } else if (cleanMsg.includes("leaked") || cleanMsg.includes("API key was reported as leaked")) {
      cleanMsg = "Chave de API vazada/bloqueada.";
    }
    console.warn(`[AI Extractor] Extração Inteligente indisponível (${cleanMsg}). O crawler clássico continuará.`);
  }
  return [];
}

// Helpers compartilhados de extração e sanitização
function limparTexto(texto: string): string {
  return (texto || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

function normalizarProductUrl(rawHref: string, baseUrl: string): string {
  if (!rawHref) return "";
  const trimmed = rawHref.trim();
  if (!trimmed || trimmed.startsWith("#") || /^(javascript|mailto|tel|data):/i.test(trimmed)) {
    return "";
  }
  try {
    const parsed = new URL(trimmed, baseUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    parsed.hash = "";
    let href = parsed.href;
    if (parsed.pathname !== "/" && href.endsWith("/")) {
      href = href.slice(0, -1);
    }
    return href;
  } catch {
    return "";
  }
}

function extrairPreco(texto: string): string {
  const clean = limparTexto(texto);
  if (!clean) return "";
  const match = clean.match(
    /(?:R\$\s*[\d.]+\s*,\s*\d{2}|R\$\s*[\d.,]+|US\$\s*[\d.,]+|\$\s*[\d.,]+|£\s*[\d.,]+|€\s*[\d.,]+)/i
  );
  return match ? limparTexto(match[0]) : "";
}

function isLikelyJunkImage(
  imgTag: cheerio.Cheerio<any>,
  absoluteImgUrl: string,
  altText: string,
  cssSelector?: string
): boolean {
  if (!absoluteImgUrl) return true;
  // Se o usuário informou um seletor CSS explícito que casa diretamente com a imagem, respeita
  if (cssSelector && imgTag.is(cssSelector)) {
    return false;
  }

  // Rejeita imagens dentro de cabeçalho, rodapé ou barras de navegação
  if (
    imgTag.closest(
      "header, footer, nav, .header, .footer, .navbar, .nav, .menu_container, .top-bar, .bottom-bar"
    ).length > 0
  ) {
    return true;
  }

  // Rejeita ícones muito pequenos por dimensão declarada
  const wAttr = parseInt(imgTag.attr("width") || "", 10);
  const hAttr = parseInt(imgTag.attr("height") || "", 10);
  if ((!Number.isNaN(wAttr) && wAttr > 0 && wAttr <= 40) || (!Number.isNaN(hAttr) && hAttr > 0 && hAttr <= 40)) {
    return true;
  }

  let decodedUrl = absoluteImgUrl;
  try {
    decodedUrl = decodeURIComponent(absoluteImgUrl);
  } catch {
    // mantém original
  }

  const lowerSrc = decodedUrl.toLowerCase();
  const classStr = (imgTag.attr("class") || "").toLowerCase();
  const idStr = (imgTag.attr("id") || "").toLowerCase();
  const lowerAlt = (altText || "").toLowerCase();

  const junkUrlTokens = [
    "logo",
    "favicon",
    "avatar",
    "companies/",
    "/widgets/",
    "selo",
    "shield",
    "/pagamento",
    "payment",
    "cart_",
    "carrinho",
    "empty",
    "vazio",
    "sprite",
    "placeholder",
    "loader",
    "loading",
    "spinner",
    "banner_",
    "banners/",
    "newsletter",
    "footer",
    "/icons/",
    "icon-",
  ];

  if (lowerSrc.endsWith(".svg") || lowerSrc.includes(".svg?")) return true;
  if (junkUrlTokens.some((tok) => lowerSrc.includes(tok))) return true;

  if (
    classStr.includes("logo") ||
    classStr.includes("banner") ||
    classStr.includes("carousel") ||
    classStr.includes("favicon") ||
    classStr.includes("avatar") ||
    idStr.includes("logo") ||
    idStr.includes("banner")
  ) {
    return true;
  }

  if (
    lowerAlt.startsWith("logo") ||
    lowerAlt.includes(" logo") ||
    lowerAlt.startsWith("banner") ||
    lowerAlt.includes("banner ") ||
    lowerAlt.includes("whatsapp") ||
    lowerAlt.includes("instagram") ||
    lowerAlt.includes("facebook")
  ) {
    return true;
  }

  return false;
}

function isLikelyJunkName(name: string): boolean {
  const lower = limparTexto(name).toLowerCase();
  if (!lower || lower.length < 3) return true;
  const blocked = [
    "logo",
    "banner",
    "carrinho",
    "sacola",
    "comprar",
    "adicionar ao carrinho",
    "menu",
    "perfil",
    "ajuda",
    "institucional",
    "whatsapp",
    "instagram",
    "facebook",
    "twitter",
    "fechar",
    "buscar",
  ];
  return blocked.some((w) => lower === w || lower.startsWith(w + " "));
}

function pickImageSrc(imgTag: cheerio.Cheerio<any>, baseUrl: string): string {
  // Nunca incluir data-nimg (é metadado numérico do Next.js, ex: "1")
  const candidates: string[] = [
    imgTag.attr("data-src") || "",
    imgTag.attr("data-lazy-src") || "",
    imgTag.attr("data-original") || "",
    imgTag.attr("data-lazy") || "",
    imgTag.attr("data-thumbnail") || "",
    imgTag.attr("data-thumb") || "",
    imgTag.attr("src") || "",
  ]
    .map((s) => s.trim())
    .filter(Boolean);

  const srcsetRaw = imgTag.attr("data-srcset") || imgTag.attr("srcset") || "";
  if (srcsetRaw) {
    const parts = srcsetRaw
      .split(",")
      .map((item) => item.trim().split(/\s+/)[0])
      .filter(Boolean);
    if (parts.length > 0) {
      // Prefere a última resolução (geralmente maior) e também mantém a primeira como opção
      candidates.push(parts[parts.length - 1], parts[0]);
    }
  }

  for (const cand of candidates) {
    const lower = cand.toLowerCase();
    const isSpacer =
      lower.startsWith("data:image/") ||
      lower.includes("pixel") ||
      lower.includes("spacer") ||
      lower.includes("blank") ||
      lower.includes("loading") ||
      lower.includes("loader") ||
      lower.includes("spinner") ||
      lower.includes("1x1") ||
      lower.includes("clear.gif") ||
      lower.includes("transparent.gif");
    if (!isSpacer) {
      const normalized = normalizarImageUrl(cand, baseUrl);
      if (normalized) return normalized;
    }
  }
  return "";
}

// Real-time server-side product scraper with SSRF protection, card-scoped extraction, and smart pagination stop
app.post("/api/scrape/run", async (req, res) => {
  try {
    const { url, urls, cssSelector, useSmartAI, maxPages } = req.body;
    let urlsToScrape: string[] = [];

    const formatUrl = (uStr: string): string => {
      let trimmed = uStr.trim();
      if (!/^https?:\/\//i.test(trimmed)) {
        trimmed = "https://" + trimmed;
      }
      return trimmed;
    };

    if (urls && Array.isArray(urls)) {
      urlsToScrape = urls
        .filter((u) => typeof u === "string" && u.trim().length > 0)
        .map((u) => formatUrl(u))
        .slice(0, MAX_URLS_PER_RUN);
    } else if (url && typeof url === "string") {
      urlsToScrape = [formatUrl(url)];
    }

    if (urlsToScrape.length === 0) {
      return res.status(400).json({ error: "Nenhuma URL válida para varredura foi informada." });
    }

    // Validação SSRF antecipada de todas as URLs informadas
    for (const candidateUrl of urlsToScrape) {
      try {
        await validatePublicHttpUrl(candidateUrl);
      } catch (secErr: any) {
        return res.status(400).json({
          error: secErr.message || "URL bloqueada pela política de segurança (apenas URLs públicas HTTP/HTTPS são permitidas).",
        });
      }
    }

    const parsedMaxPages = Number(maxPages);
    const crawlerMaxPages =
      Number.isFinite(parsedMaxPages) && parsedMaxPages > 0
        ? Math.min(Math.floor(parsedMaxPages), MAX_PAGES_LIMIT)
        : DEFAULT_MAX_PAGES;

    const HEADERS = {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
      "Accept-Language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
      "Cache-Control": "no-cache",
      Pragma: "no-cache",
    };

    console.log(`[Scraper] Iniciando captura para ${urlsToScrape.length} URL(s) (limite ${crawlerMaxPages} pág/URL, ${MAX_ITEMS_LIMIT} itens)`);

    const allProducts: any[] = [];
    const seenProductKeys = new Set<string>();
    const seenImageKeys = new Set<string>();
    let lastHttpErrorStatus = 0;
    let lastHttpErrorText = "";

    const getProductDedupKey = (p: { name: string; imageUrl: string; siteUrl: string }, pageUrl: string, rootUrl: string): string => {
      const normSite = normalizarProductUrl(p.siteUrl, pageUrl);
      const normPage = normalizarProductUrl(pageUrl, pageUrl);
      const normRoot = normalizarProductUrl(rootUrl, rootUrl);
      if (normSite && normSite !== normPage && normSite !== normRoot) {
        return `url:${normSite}`;
      }
      return `item:${p.imageUrl}::${limparTexto(p.name).toLowerCase()}`;
    };

    for (let uIdx = 0; uIdx < urlsToScrape.length; uIdx++) {
      if (allProducts.length >= MAX_ITEMS_LIMIT) break;

      const targetUrl = urlsToScrape[uIdx];
      let targetOrigin = "";
      try {
        targetOrigin = new URL(targetUrl).origin;
      } catch {
        continue;
      }
      console.log(`[Scraper] [${uIdx + 1}/${urlsToScrape.length}] Iniciando captura para a URL: ${targetUrl}`);

      // Fetch initial page safely (blocks SSRF & unsafe redirects)
      let initialHtml = "";
      let resolvedInitialUrl = targetUrl;
      try {
        const { response, finalUrl } = await safeFetch(targetUrl, { headers: HEADERS });
        resolvedInitialUrl = finalUrl;
        if (response.ok) {
          initialHtml = await readResponseTextLimited(response, MAX_HTML_BYTES);
        } else {
          lastHttpErrorStatus = response.status;
          lastHttpErrorText = response.statusText || `Código de status ${response.status}`;
          console.warn(`[Scraper] Falha ao carregar página inicial para ${targetUrl}: status ${response.status}`);
        }
      } catch (e: any) {
        if (e instanceof UnsafeUrlError) {
          return res.status(400).json({ error: e.message });
        }
        console.warn(`[Scraper] Erro ao carregar página inicial para ${targetUrl}:`, e.message);
        lastHttpErrorText = e.message || String(e);
      }

      let nextJsSuccess = false;
      let products: any[] = [];

      // Try Next.js Server Actions Dynamic Capture when applicable
      if (initialHtml) {
        let actionId = "";
        let categoryIds: number[] = [];
        let totalPages = 1;

        const urlMatch = targetUrl.match(/\/categoria\/.*\.(\d+)/) || targetUrl.match(/\/categoria\/.*-(\d+)/);
        if (urlMatch) {
          categoryIds = [parseInt(urlMatch[1], 10)];
        }

        const $ = cheerio.load(initialHtml);
        let allScriptsText = "";
        $("script").each((_, el) => {
          allScriptsText += $(el).text() + "\n";
        });

        const actionKeyMatch = allScriptsText.match(/fetchProductsAction[^$]*?\$h?(\w+)/);
        if (actionKeyMatch) {
          const key = actionKeyMatch[1];
          let index = allScriptsText.indexOf(key + ":");
          if (index === -1) index = allScriptsText.indexOf(`"${key}":`);
          if (index === -1) {
            const regex = new RegExp(`\\b${key}\\b`, "g");
            let m;
            while ((m = regex.exec(allScriptsText)) !== null) {
              const sub = allScriptsText.substring(m.index, m.index + 350);
              if (sub.includes("id") && /[a-f0-9]{40,45}/.test(sub)) {
                index = m.index;
                break;
              }
            }
          }

          if (index !== -1) {
            const sub = allScriptsText.substring(index, index + 350);
            const hexMatch = sub.match(/[a-f0-9]{40,45}/);
            if (hexMatch) actionId = hexMatch[0];
          }

          const totalPagesMatch = allScriptsText.match(/\\?"totalPages\\?"\s*:\s*(\d+)/i);
          if (totalPagesMatch) totalPages = parseInt(totalPagesMatch[1], 10);

          if (categoryIds.length === 0) {
            const categoryIdsMatch = allScriptsText.match(/\\?"category_ids\\?"\s*:\s*\[([\d,\s]+)\]/i);
            if (categoryIdsMatch) {
              categoryIds = categoryIdsMatch[1].split(",").map((s) => parseInt(s.trim(), 10));
            }
          }
        }

        if (actionId && categoryIds.length > 0) {
          const cappedPages = Math.min(Math.max(1, totalPages), crawlerMaxPages);
          console.log(`[Next.js Action Detected] Action ID: ${actionId}, Category IDs: [${categoryIds.join(", ")}], Pages: ${cappedPages}`);
          nextJsSuccess = true;

          const actionHeaders = {
            "User-Agent": HEADERS["User-Agent"],
            "Next-Action": actionId,
            "Content-Type": "text/plain;charset=UTF-8",
          };

          for (let page = 1; page <= cappedPages; page++) {
            if (allProducts.length + products.length >= MAX_ITEMS_LIMIT) break;
            const payload = [
              {
                category_ids: categoryIds,
                brand_ids: undefined,
                characteristics: undefined,
                order: undefined,
                page,
              },
            ];

            try {
              const { response: actionRes } = await safeFetch(resolvedInitialUrl, {
                method: "POST",
                headers: actionHeaders,
                body: JSON.stringify(payload),
              });

              if (!actionRes.ok) {
                console.warn(`[Next.js Action Scraper] Erro na página ${page}: status ${actionRes.status}`);
                break;
              }

              const text = await readResponseTextLimited(actionRes, MAX_HTML_BYTES);
              const lines = text.split("\n");
              let itemsFound = 0;

              for (const line of lines) {
                const startIdx = line.indexOf("{");
                if (startIdx === -1) continue;
                try {
                  const parsed = JSON.parse(line.substring(startIdx));
                  let foundArray: any[] | null = null;
                  const scanForProducts = (obj: any) => {
                    if (!obj || typeof obj !== "object") return;
                    if (Array.isArray(obj.products)) {
                      foundArray = obj.products;
                      return;
                    }
                    for (const k of Object.keys(obj)) {
                      if (obj[k] && typeof obj[k] === "object") {
                        scanForProducts(obj[k]);
                        if (foundArray) return;
                      }
                    }
                  };
                  scanForProducts(parsed);
                  if (!foundArray && Array.isArray(parsed)) foundArray = parsed;

                  if (foundArray && Array.isArray(foundArray)) {
                    for (const p of foundArray) {
                      if (!p || !p.name) continue;
                      const finalPrice =
                        typeof p.price === "number"
                          ? p.price === 0
                            ? "Grátis / Brinde"
                            : `R$ ${p.price.toFixed(2).replace(".", ",")}`
                          : limparTexto(String(p.price || "")) || "Preço sob consulta";

                      const sitePUrl = p.slug
                        ? normalizarProductUrl(`/produto/${p.slug}`, targetOrigin)
                        : resolvedInitialUrl;

                      const rawImg = p.images && p.images[0] ? p.images[0] : p.image || p.imageUrl || "";
                      const finalImgUrl = normalizarImageUrl(rawImg, targetOrigin);
                      if (!finalImgUrl) continue;

                      const itemObj = {
                        name: limparTexto(String(p.name)),
                        imageUrl: finalImgUrl,
                        price: finalPrice,
                        siteUrl: sitePUrl || resolvedInitialUrl,
                      };
                      const key = getProductDedupKey(itemObj, resolvedInitialUrl, targetUrl);
                      if (!seenProductKeys.has(key)) {
                        seenProductKeys.add(key);
                        if (itemObj.imageUrl) seenImageKeys.add(itemObj.imageUrl);
                        products.push(itemObj);
                        itemsFound++;
                      }
                    }
                  }
                } catch {
                  // Ignora linha que não é JSON válido
                }
              }

              console.log(`[Next.js Action Scraper] Extraídos ${itemsFound} novos produtos na página ${page}.`);
              if (itemsFound === 0) {
                console.log(`[Next.js Action Scraper] Página ${page} sem produtos novos. Encerrando paginação.`);
                break;
              }
              await new Promise((r) => setTimeout(r, 120));
            } catch (err: any) {
              if (err instanceof UnsafeUrlError) throw err;
              console.warn(`[Next.js Action Scraper] Erro na página ${page}:`, err.message);
              break;
            }
          }
        }
      }

      // Cheerio HTML Crawler (Strategy 1: JSON-LD + Strategy 2A: Card-Scoped + Strategy 2B: Bounded Fallback)
      if (!nextJsSuccess || products.length === 0) {
        console.log(`[Scraper] Executando crawler HTML estruturado para ${targetUrl}...`);
        products = [];
        const scrapedUrls = new Set<string>();
        const pagesToScrape: string[] = [resolvedInitialUrl];
        const urlBase = resolvedInitialUrl.split("?")[0];
        let pageCount = 0;

        while (
          pagesToScrape.length > 0 &&
          pageCount < crawlerMaxPages &&
          allProducts.length + products.length < MAX_ITEMS_LIMIT
        ) {
          const currentUrl = pagesToScrape.shift()!;
          const normCurrent = normalizarProductUrl(currentUrl, currentUrl) || currentUrl;
          if (scrapedUrls.has(normCurrent)) continue;
          scrapedUrls.add(normCurrent);
          pageCount++;

          console.log(`[Crawler] Página ${pageCount}/${crawlerMaxPages}: ${currentUrl}`);

          try {
            let html = "";
            let effectiveUrl = currentUrl;

            if (pageCount === 1 && initialHtml) {
              html = initialHtml;
            } else {
              const debounceMs = 350 + Math.floor(Math.random() * 450);
              await new Promise((r) => setTimeout(r, debounceMs));

              const { response: resp, finalUrl } = await safeFetch(currentUrl, { headers: HEADERS });
              effectiveUrl = finalUrl;
              if (!resp.ok) {
                lastHttpErrorStatus = resp.status;
                lastHttpErrorText = resp.statusText || `Status ${resp.status}`;
                if (resp.status === 404) break;
                continue;
              }
              html = await readResponseTextLimited(resp, MAX_HTML_BYTES);
            }

            const $ = cheerio.load(html);
            const pageProducts: any[] = [];

            // --- ESTRATÉGIA 1: JSON-LD (LD+JSON) ---
            try {
              $('script[type="application/ld+json"]').each((_, el) => {
                const rawJson = $(el).text();
                if (!rawJson) return;
                try {
                  const parsed = JSON.parse(rawJson);
                  const rawList = Array.isArray(parsed) ? parsed : [parsed];
                  const items: any[] = [];
                  for (const entry of rawList) {
                    if (entry && Array.isArray(entry["@graph"])) {
                      items.push(...entry["@graph"]);
                    } else if (entry) {
                      items.push(entry);
                    }
                  }

                  for (const item of items) {
                    const isProduct =
                      item["@type"] === "Product" ||
                      item["type"] === "Product" ||
                      (item["@type"] && String(item["@type"]).includes("Product"));

                    if (!isProduct) continue;

                    const name = limparTexto(item.name || item.title || "");
                    let rawImg = "";
                    if (Array.isArray(item.image)) {
                      rawImg = item.image[0] || "";
                    } else if (typeof item.image === "string") {
                      rawImg = item.image;
                    } else if (item.image && typeof item.image === "object") {
                      rawImg = item.image.url || "";
                    }
                    const imageUrl = normalizarImageUrl(rawImg, effectiveUrl);

                    let price = "Preço sob consulta";
                    if (item.offers) {
                      const o = Array.isArray(item.offers) ? item.offers[0] : item.offers;
                      if (o) {
                        const pVal = o.price ?? o.lowPrice ?? o.highPrice;
                        if (pVal !== undefined && pVal !== null && String(pVal).trim() !== "") {
                          const curr = o.priceCurrency === "BRL" || !o.priceCurrency ? "R$" : o.priceCurrency;
                          price = limparTexto(`${curr} ${pVal}`);
                        }
                      }
                    }

                    const siteUrl =
                      normalizarProductUrl(item.url || item["@id"] || "", effectiveUrl) || effectiveUrl;

                    if (name && !isLikelyJunkName(name) && imageUrl) {
                      pageProducts.push({ name, imageUrl, price, siteUrl });
                    }
                  }
                } catch {
                  // JSON-LD malformado
                }
              });
            } catch (err) {
              console.warn("[Crawler] Falha ao analisar LD+JSON:", err);
            }

            // --- ESTRATÉGIA 2A: Extração estritamente delimitada por Card de Produto ---
            const extractFromCard = (card: cheerio.Cheerio<any>): any | null => {
              // 1. Imagem principal do card (ignorando logos/ícones/svgs/data-nimg)
              let imageUrl = "";
              let imgAlt = "";
              card.find("img").each((_, imgEl) => {
                if (imageUrl) return;
                const imgTag = $(imgEl);
                const candSrc = pickImageSrc(imgTag, effectiveUrl);
                if (!candSrc) return;
                const alt = limparTexto(imgTag.attr("alt") || imgTag.attr("title") || "");
                if (isLikelyJunkImage(imgTag, candSrc, alt, cssSelector)) return;
                imageUrl = candSrc;
                imgAlt = alt;
              });

              if (!imageUrl) return null;

              // 2. Link direto do produto dentro do card
              let productSiteUrl = "";
              const preferredLinks = card
                .find('a[href*="/produto/"], a[href*="/product/"], a[href*="/p/"], h1 a[href], h2 a[href], h3 a[href], h4 a[href]')
                .toArray();
              const allCardLinks = [...preferredLinks, ...card.find("a[href]").toArray()];

              for (const linkEl of allCardLinks) {
                const a = $(linkEl);
                const href = a.attr("href") || "";
                const resolved = normalizarProductUrl(href, effectiveUrl);
                if (!resolved) continue;
                const lowerHref = resolved.toLowerCase();
                if (
                  lowerHref.includes("/marca/") ||
                  lowerHref.includes("/brand/") ||
                  lowerHref.includes("/carrinho") ||
                  lowerHref.includes("/cart")
                ) {
                  continue;
                }
                productSiteUrl = resolved;
                break;
              }
              if (!productSiteUrl) productSiteUrl = effectiveUrl;

              // 3. Nome real do produto (priorizando títulos e ignorando badges de marca/botões)
              let name = "";
              const titleSelectors = [
                "h3 a",
                "h2 a",
                "h1 a",
                "h4 a",
                "h3",
                "h2",
                "h1",
                "h4",
                '[class*="product-card-title"]',
                '[class*="product-title"]',
                '[class*="product-name"]',
                '[class*="title"]:not([class*="brand"])',
                '[class*="name"]:not([class*="brand"])',
                '[class*="nome"]',
              ];
              for (const sel of titleSelectors) {
                const el = card.find(sel).first();
                if (el.length > 0) {
                  const t = limparTexto(el.attr("title") || el.text());
                  if (t && !isLikelyJunkName(t)) {
                    name = t;
                    break;
                  }
                }
              }

              if (!name && imgAlt && !isLikelyJunkName(imgAlt)) {
                name = imgAlt;
              }
              if (!name) {
                const linkTitle = limparTexto(card.find("a[title]").first().attr("title") || "");
                if (linkTitle && !isLikelyJunkName(linkTitle)) {
                  name = linkTitle;
                }
              }
              if (!name || isLikelyJunkName(name)) return null;

              // 4. Preço real exclusivamente dentro do card (prioriza elementos visíveis de preço)
              let price = "";
              const priceSelectors = [
                '[class*="price-standard"]',
                '[class*="current-price"]',
                '[class*="sale-price"]',
                ".price_color",
                '[class*="price"]:not([aria-hidden="true"])',
                '[class*="preco"]:not([aria-hidden="true"])',
                '[id*="price"]',
                '[id*="preco"]',
                ".val",
                ".valor",
              ];
              for (const sel of priceSelectors) {
                const pElems = card.find(sel).toArray();
                for (const pEl of pElems) {
                  const found = extrairPreco($(pEl).text());
                  if (found) {
                    price = found;
                    break;
                  }
                }
                if (price) break;
              }
              if (!price) {
                price = extrairPreco(card.text()) || "Preço sob consulta";
              }

              return {
                name,
                imageUrl,
                price,
                siteUrl: productSiteUrl,
              };
            };

            const cardSelectors = cssSelector
              ? [cssSelector]
              : [
                  "article.efa-product-card",
                  'article[class*="product"]',
                  "article.product_pod",
                  "li.product",
                  '[data-testid*="product-card"]',
                  'div[class*="product-card"]',
                  'div[class*="product_card"]',
                  'div[class*="card-product"]',
                  'div[class*="product-item"]',
                  'li[class*="product"]',
                ];

            const matchedCards: cheerio.Cheerio<any>[] = [];
            for (const sel of cardSelectors) {
              let found: cheerio.Cheerio<any>;
              try {
                found = $(sel);
              } catch {
                continue;
              }
              if (found.length === 0) continue;

              found.each((_, el) => {
                let card = $(el);
                // Se o seletor manual apontou para <img>, sobe apenas até o card mais próximo
                if (card.is("img")) {
                  const closestCard = card.closest(
                    'article, li, [class*="product-card"], [class*="product_card"], [class*="product-item"], [class*="card"]'
                  );
                  card = closestCard.length > 0 && closestCard.find("img").length <= 3 ? closestCard : card.parent();
                }
                // Evita duplicar se um container envolver outros cards
                if (card.find(sel).length > 0 && !card.is("img")) return;
                matchedCards.push(card);
              });

              if (matchedCards.length > 0) break;
            }

            if (matchedCards.length > 0) {
              for (const card of matchedCards) {
                const extracted = extractFromCard(card);
                if (extracted) {
                  pageProducts.push(extracted);
                }
              }
            }

            // --- ESTRATÉGIA 2B: Fallback Heurístico Delimitado (apenas se Estratégias 1 e 2A não acharam cards) ---
            if (pageProducts.length === 0) {
              const candidates: { name: string; imageUrl: string; price: string; siteUrl: string; score: number }[] = [];

              $("img").each((_, elem) => {
                const imgTag = $(elem);
                const absoluteImgUrl = pickImageSrc(imgTag, effectiveUrl);
                if (!absoluteImgUrl) return;

                const altText = limparTexto(imgTag.attr("alt") || imgTag.attr("title") || "");
                if (isLikelyJunkImage(imgTag, absoluteImgUrl, altText, cssSelector)) return;

                let name = altText;
                let price = "";
                let resolvedSiteUrl = effectiveUrl;
                let hasProductClass = false;
                let score = 0;

                if (imgTag.closest("main, #content, #main, .main, .content, .products, .vitrine, .showcase").length > 0) {
                  score += 25;
                }

                // Sobe no máximo 4 níveis, PARANDO antes de invadir o grid inteiro (mais de 1 imagem de produto no container)
                let parent = imgTag.parent();
                for (let d = 0; d < 4; d++) {
                  if (!parent || parent.length === 0) break;
                  const pTag = (parent.prop("tagName") || "").toLowerCase();
                  const pClass = String(parent.attr("class") || "").toLowerCase();
                  const pId = String(parent.attr("id") || "").toLowerCase();

                  if (
                    ["body", "html", "main", "section", "ul", "header", "footer", "nav"].includes(pTag) ||
                    pClass.includes("grid") ||
                    pClass.includes("product-list") ||
                    pClass.includes("products") ||
                    pClass.includes("vitrine") ||
                    pClass.includes("showcase")
                  ) {
                    break;
                  }

                  // Se o container já engloba múltiplos cards/imagens de produtos, paramos antes de vazar preço de outro item
                  if (parent.find("article").length > 1 || parent.find('a[href*="/produto/"], a[href*="/product/"]').length > 2) {
                    break;
                  }

                  if (pClass.includes("product") || pClass.includes("card") || pClass.includes("item") || pId.includes("product")) {
                    hasProductClass = true;
                  }

                  if (resolvedSiteUrl === effectiveUrl) {
                    const aTag = parent.is("a[href]") ? parent : parent.find("a[href]").first();
                    const candidateLink = normalizarProductUrl(aTag.attr("href") || "", effectiveUrl);
                    if (candidateLink) resolvedSiteUrl = candidateLink;
                  }

                  if (!name || isLikelyJunkName(name)) {
                    const heading = parent.find('h1, h2, h3, h4, [class*="title"], [class*="name"], [class*="nome"]').first();
                    if (heading.length > 0) {
                      const hText = limparTexto(heading.text());
                      if (hText && !isLikelyJunkName(hText)) name = hText;
                    }
                  }

                  if (!price) {
                    const pElem = parent.find('[class*="price"], [class*="preco"], .price_color, .val, .valor').first();
                    if (pElem.length > 0) {
                      price = extrairPreco(pElem.text());
                    }
                    if (!price) {
                      price = extrairPreco(parent.text());
                    }
                  }

                  parent = parent.parent();
                }

                if (cssSelector && imgTag.is(cssSelector)) score += 80;
                if (name && !isLikelyJunkName(name)) score += 20;
                else return;

                if (price) score += 35;
                else price = "Preço sob consulta";

                if (hasProductClass) score += 20;
                if (resolvedSiteUrl !== effectiveUrl) score += 15;

                if (score >= 30) {
                  candidates.push({
                    name,
                    imageUrl: absoluteImgUrl,
                    price,
                    siteUrl: resolvedSiteUrl,
                    score,
                  });
                }
              });

              candidates.sort((a, b) => b.score - a.score);
              for (const cand of candidates) {
                pageProducts.push({
                  name: cand.name,
                  imageUrl: cand.imageUrl,
                  price: cand.price,
                  siteUrl: cand.siteUrl,
                });
              }
            }

            // Deduplicação por URL do produto (e fallback por imagem+nome quando siteUrl é genérico)
            let newOnPage = 0;
            for (const p of pageProducts) {
              if (allProducts.length + products.length >= MAX_ITEMS_LIMIT) break;
              const dedupKey = getProductDedupKey(p, effectiveUrl, targetUrl);
              if (seenProductKeys.has(dedupKey)) continue;
              // Também evita duplicar exatamente a mesma imagem na mesma corrida quando não há URL única de produto
              if (dedupKey.startsWith("item:") && seenImageKeys.has(p.imageUrl)) continue;

              seenProductKeys.add(dedupKey);
              seenImageKeys.add(p.imageUrl);
              products.push(p);
              newOnPage++;
            }

            console.log(
              `[Crawler] Página ${pageCount}: ${pageProducts.length} candidatos -> ${newOnPage} produtos novos únicos.`
            );

            // REGRA CRÍTICA: Para a paginação imediatamente quando uma página não trouxer produtos novos
            if (newOnPage === 0) {
              console.log(`[Crawler] Página ${pageCount} não trouxe produtos novos. Encerrando paginação.`);
              break;
            }

            if (pageCount >= crawlerMaxPages || allProducts.length + products.length >= MAX_ITEMS_LIMIT) {
              break;
            }

            // Descoberta de próxima página (apenas um passo por vez)
            let nextPageUrl = "";
            const relNext = $('link[rel="next"], a[rel="next"]').first().attr("href");
            if (relNext) {
              nextPageUrl = normalizarProductUrl(relNext, effectiveUrl);
            }

            if (!nextPageUrl) {
              $("a[href]").each((_, elem) => {
                if (nextPageUrl) return;
                const a = $(elem);
                const href = a.attr("href") || "";
                const resolved = normalizarProductUrl(href, effectiveUrl);
                if (!resolved || !resolved.startsWith(urlBase.split("?")[0])) return;

                const normResolved = resolved;
                if (scrapedUrls.has(normResolved)) return;

                const txt = limparTexto(a.text()).toLowerCase();
                const cls = (a.attr("class") || "").toLowerCase();
                const isNextText =
                  /^(próxima|proximo|próximo|next|carregar mais|ver mais|load more|mais produtos|>|›|»)$/i.test(txt) ||
                  cls.includes("next");

                const expectedNextNum = pageCount + 1;
                const matchesNextParam =
                  resolved.includes(`page=${expectedNextNum}`) ||
                  resolved.includes(`pagina=${expectedNextNum}`) ||
                  resolved.includes(`/page/${expectedNextNum}`) ||
                  resolved.includes(`/pagina/${expectedNextNum}`);

                if (isNextText || matchesNextParam || txt === String(expectedNextNum)) {
                  nextPageUrl = resolved;
                }
              });
            }

            // Fallback de paginação sequencial controlado (1 próxima página por vez)
            if (!nextPageUrl) {
              try {
                const u = new URL(effectiveUrl);
                u.hash = "";
                u.searchParams.set("page", String(pageCount + 1));
                const guessedNext = u.href;
                if (!scrapedUrls.has(guessedNext)) {
                  nextPageUrl = guessedNext;
                }
              } catch {
                // ignora
              }
            }

            if (nextPageUrl && !scrapedUrls.has(nextPageUrl) && !pagesToScrape.includes(nextPageUrl)) {
              pagesToScrape.push(nextPageUrl);
            }
          } catch (err: any) {
            if (err instanceof UnsafeUrlError) {
              return res.status(400).json({ error: err.message });
            }
            console.warn(`[Crawler] Erro ao raspar página ${currentUrl}:`, err.message || err);
            break;
          }
        }
      }

      // Se o usuário solicitou o modo IA ou se não encontramos nenhum produto pelo crawler tradicional, usamos a Extração Inteligente com IA
      if ((useSmartAI || products.length === 0) && initialHtml) {
        console.log(`[Crawler] Inteligência artificial ativada / fallback acionado para: ${targetUrl}`);
        const aiParsedProducts = await extrairProdutosComIA(initialHtml, resolvedInitialUrl);
        if (aiParsedProducts && aiParsedProducts.length > 0) {
          for (const aiItem of aiParsedProducts) {
            if (allProducts.length + products.length >= MAX_ITEMS_LIMIT) break;
            const cleanName = limparTexto(aiItem.name || "");
            const cleanImg = normalizarImageUrl(aiItem.imageUrl || "", resolvedInitialUrl);
            const cleanSite = normalizarProductUrl(aiItem.siteUrl || "", resolvedInitialUrl) || resolvedInitialUrl;
            if (!cleanName || isLikelyJunkName(cleanName) || !cleanImg) continue;
            const itemObj = {
              name: cleanName,
              imageUrl: cleanImg,
              price: limparTexto(aiItem.price || "") || "Preço sob consulta",
              siteUrl: cleanSite,
            };
            const key = getProductDedupKey(itemObj, resolvedInitialUrl, targetUrl);
            if (!seenProductKeys.has(key)) {
              seenProductKeys.add(key);
              seenImageKeys.add(cleanImg);
              products.push(itemObj);
            }
          }
        }
      }

      for (const p of products) {
        if (allProducts.length >= MAX_ITEMS_LIMIT) break;
        allProducts.push(p);
      }

      if (urlsToScrape.length > 1 && uIdx < urlsToScrape.length - 1) {
        await new Promise((r) => setTimeout(r, 150));
      }
    }

    console.log(`[Scraper] Finalizado consolidado. Total de produtos únicos extraídos: ${allProducts.length}`);

    if (allProducts.length === 0 && lastHttpErrorStatus > 0) {
      if (lastHttpErrorStatus === 403 || lastHttpErrorStatus === 401) {
        return res.status(lastHttpErrorStatus).json({
          error: `O site de destino bloqueou a requisição automática (Erro ${lastHttpErrorStatus}). O site pode possuir proteção anti-robôs ativa. Tente ajustar os seletores ou ativar o modo "Extração por IA".`,
        });
      }
      return res.status(lastHttpErrorStatus).json({
        error: `O site de destino respondeu com erro HTTP ${lastHttpErrorStatus} (${lastHttpErrorText}). Não foi possível baixar os produtos.`,
      });
    }

    res.json({ products: allProducts, total: allProducts.length });
  } catch (err: any) {
    if (err instanceof UnsafeUrlError) {
      return res.status(400).json({ error: err.message });
    }
    console.error("Erro na rotina do Scraper:", err);
    res.status(500).json({ error: "Erro de conexão ou ao analisar o site alvo." });
  }
});

// Dynamic Target URL Structure Discovery mapping API (AI-Powered)
app.post("/api/scrape/discovery", async (req, res) => {
  try {
    const { url } = req.body;
    if (!url || typeof url !== "string") {
      return res.status(400).json({ error: "URL é obrigatória para o mapeamento da estrutura do e-commerce." });
    }

    let targetUrl = url.trim();
    if (!/^https?:\/\//i.test(targetUrl)) {
      targetUrl = "https://" + targetUrl;
    }

    // Proteção SSRF
    let urlObj: URL;
    try {
      urlObj = await validatePublicHttpUrl(targetUrl);
    } catch (secErr: any) {
      return res.status(400).json({ error: secErr.message || "URL inválida ou não pública." });
    }

    const HEADERS = {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
      "Accept-Language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
    };

    console.log(`[Discovery] Mapeando estrutura para a URL: ${urlObj.href}`);

    let html = "";
    let finalTargetUrl = urlObj.href;
    try {
      const { response, finalUrl } = await safeFetch(urlObj.href, { headers: HEADERS });
      finalTargetUrl = finalUrl;
      if (!response.ok) {
        throw new Error(`Servidor respondeu com status ${response.status}`);
      }
      html = await readResponseTextLimited(response, MAX_HTML_BYTES);
    } catch (e: any) {
      if (e instanceof UnsafeUrlError) {
        return res.status(400).json({ error: e.message });
      }
      console.warn(`[Discovery] Erro ao carregar URL de mapeamento:`, e.message || e);
      return res.status(502).json({
        error: `Não foi possível carregar a página para mapear. Verifique se a URL está ativa ou acessível publicamente. Detalhes: ${e.message || e}`,
      });
    }

    const $ = cheerio.load(html);
    const linkCandidates: { label: string; url: string; score: number }[] = [];
    const domain = new URL(finalTargetUrl).hostname;

    const normalizarTexto = (texto: string): string => {
      if (!texto) return "";
      return texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
    };

    $("a").each((_, el) => {
      const a = $(el);
      const label = a.text().replace(/\s+/g, " ").trim();
      const href = a.attr("href");

      if (!href || !label || label.length < 2 || label.length > 60) return;
      if (href.startsWith("javascript:") || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:"))
        return;

      let absoluteUrl = href;
      try {
        absoluteUrl = new URL(href, finalTargetUrl).href;
      } catch {
        return;
      }

      try {
        const parsedUrl = new URL(absoluteUrl);
        if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") return;
        if (parsedUrl.hostname !== domain && !parsedUrl.hostname.endsWith(`.${domain}`)) {
          return;
        }

        const lowerUrl = absoluteUrl.toLowerCase();
        const lowerLabel = label.toLowerCase();

        const isHelpOrSystem =
          lowerUrl.includes("/carrinho") ||
          lowerUrl.includes("/cart") ||
          lowerUrl.includes("/sacola") ||
          lowerUrl.includes("/checkout") ||
          lowerUrl.includes("/basket") ||
          lowerUrl.includes("/login") ||
          lowerUrl.includes("/cadastro") ||
          lowerUrl.includes("/register") ||
          lowerUrl.includes("/minha-conta") ||
          lowerUrl.includes("/my-account") ||
          lowerUrl.includes("/perfil") ||
          lowerUrl.includes("/profile") ||
          lowerUrl.includes("/senha") ||
          lowerUrl.includes("/password") ||
          lowerUrl.includes("/fale-conosco") ||
          lowerUrl.includes("/contato") ||
          lowerUrl.includes("/contact") ||
          lowerUrl.includes("/suporte") ||
          lowerUrl.includes("/support") ||
          lowerUrl.includes("/ajuda") ||
          lowerUrl.includes("/help") ||
          lowerUrl.includes("/faq") ||
          lowerUrl.includes("/sobre") ||
          lowerUrl.includes("/about") ||
          lowerUrl.includes("/quemsomos") ||
          lowerUrl.includes("/quem-somos") ||
          lowerUrl.includes("/empresa") ||
          lowerUrl.includes("/politica") ||
          lowerUrl.includes("/policy") ||
          lowerUrl.includes("/termos") ||
          lowerUrl.includes("/terms") ||
          lowerUrl.includes("/privacidade") ||
          lowerUrl.includes("/privacy") ||
          lowerUrl.includes("/blog") ||
          lowerUrl.includes("/noticias") ||
          lowerUrl.includes("/news") ||
          lowerUrl.includes("/vagas") ||
          lowerUrl.includes("/trabalhe") ||
          lowerLabel === "home" ||
          lowerLabel === "página inicial" ||
          lowerLabel === "inicio" ||
          lowerLabel === "início" ||
          lowerLabel === "sobre nós" ||
          lowerLabel === "contato" ||
          lowerLabel === "ajuda" ||
          lowerLabel.includes("meus pedidos") ||
          lowerLabel.includes("favoritos") ||
          lowerLabel.includes("entrar") ||
          lowerLabel.includes("cadastrar") ||
          lowerLabel.includes("criar conta") ||
          lowerLabel.includes("sacola");

        if (isHelpOrSystem) return;

        let score = 20;
        let isInsideMenu = false;
        let parent = a.parent();
        for (let d = 0; d < 10; d++) {
          if (!parent || parent.length === 0) break;
          const tagName = parent.prop("tagName")?.toLowerCase();
          const className = String(parent.attr("class") || "").toLowerCase();
          const idName = String(parent.attr("id") || "").toLowerCase();

          if (
            tagName === "nav" ||
            tagName === "header" ||
            tagName === "aside" ||
            className.includes("menu") ||
            className.includes("nav") ||
            className.includes("dropdown") ||
            className.includes("category") ||
            className.includes("categoria") ||
            className.includes("departamento") ||
            className.includes("sidebar") ||
            className.includes("megamenu") ||
            idName.includes("menu") ||
            idName.includes("nav") ||
            idName.includes("categoria") ||
            idName.includes("departamento")
          ) {
            isInsideMenu = true;
          }
          if (tagName === "li") score += 15;
          parent = parent.parent();
        }

        if (isInsideMenu) score += 40;

        if (
          lowerUrl.includes("/categoria-produto/") ||
          lowerUrl.includes("/product-category/") ||
          lowerUrl.includes("/categoria/") ||
          lowerUrl.includes("/category/") ||
          lowerUrl.includes("/secao/") ||
          lowerUrl.includes("/departamento/") ||
          lowerUrl.includes("/colecao/") ||
          lowerUrl.includes("/collections/") ||
          lowerUrl.includes("/collection/") ||
          lowerUrl.includes("/shop") ||
          lowerUrl.includes("/c/")
        ) {
          score += 55;
        }

        const normLabel = normalizarTexto(label);
        const normUrl = normalizarTexto(absoluteUrl);
        const keywords = [
          "perfume",
          "arabe",
          "frances",
          "nicho",
          "miniatura",
          "splash",
          "skincare",
          "eletronic",
          "limpeza",
          "embalag",
          "descart",
          "book",
          "livro",
        ];
        if (keywords.some((kw) => normLabel.includes(kw) || normUrl.includes(kw))) {
          score += 45;
        }

        if (a.parent().children("a, li").length > 3) score += 15;
        if (label === label.toUpperCase()) score += 15;

        const isProductPage =
          (lowerUrl.includes("/produto/") && !lowerUrl.includes("/categoria-produto/")) ||
          (lowerUrl.includes("/product/") && !lowerUrl.includes("/product-category/")) ||
          lowerUrl.match(/[?&](p|page)=\d+/) ||
          lowerUrl.includes("page=") ||
          lowerUrl.includes("pagina=");

        if (isProductPage) score -= 45;

        if (score >= 15 && !linkCandidates.some((c) => c.url === absoluteUrl)) {
          linkCandidates.push({ label, url: absoluteUrl, score });
        }
      } catch {
        // ignora
      }
    });

    const sortedCandidates = linkCandidates.sort((a, b) => b.score - a.score);
    console.log(`[Discovery] Encontrados ${sortedCandidates.length} links potenciais de categorias.`);

    const heuristicCategories = sortedCandidates.slice(0, 40).map((c) => ({
      label: c.label,
      url: c.url,
    }));

    const apiKey = process.env.GEMINI_API_KEY;
    if (apiKey) {
      try {
        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: {
            headers: {
              "User-Agent": "aistudio-build",
            },
          },
        });

        const sampleLinks = sortedCandidates.slice(0, 40).map((c) => ({
          label: c.label,
          url: c.url,
        }));

        const pageTitle = $("title").text().trim();
        const mainHeadings: string[] = [];
        $("h1, h2")
          .slice(0, 6)
          .each((_, el) => {
            mainHeadings.push($(el).text().trim());
          });

        const systemInstruction = `Você é um analista inteligente de e-commerce. Sua especialidade é deduzir as categorias, seções de produtos e seletores de um site com base no título e na lista de links.
Você deve responder estritamente usando JSON válido em português brasileiro.`;

        const prompt = `Analise a estrutura do site (URL inicial: ${finalTargetUrl}) para encontrar as categorias de catálogo e seletores de produtos.
Título detectado: "${pageTitle}"
Principais cabeçalhos textuais da página: [${mainHeadings.join(", ")}]

Amostra de links coletados do site:
${JSON.stringify(sampleLinks, null, 2)}

Encontre de 5 a 15 links de categorias válidos que servem para listar produtos.
Gere sua resposta no formato JSON exato abaixo:
{
  "categories": [
    { "label": "Nome da Categoria amigável", "url": "URL absoluta direta de destino" }
  ],
  "detectedStoreType": "Shopify / WooCommerce / VTEX / Magento / Next.js / Custom",
  "suggestedSelectors": [
    "lista de seletores recomendados para achar cards de produtos"
  ],
  "explanation": "Uma breve frase explicando a arquitetura detectada"
}`;

        const geminiRes = await ai.models.generateContent({
          model: "gemini-3.5-flash",
          contents: prompt,
          config: {
            systemInstruction,
            responseMimeType: "application/json",
          },
        });

        const parsed = JSON.parse((geminiRes.text || "{}").trim());
        if (parsed && Array.isArray(parsed.categories) && parsed.categories.length > 0) {
          return res.json({
            categories: parsed.categories,
            detectedStoreType: parsed.detectedStoreType || "Custom",
            suggestedSelectors: parsed.suggestedSelectors || [],
            explanation: parsed.explanation || "Estrutura do site analisada com sucesso.",
          });
        }
      } catch (geminiErr: any) {
        console.warn(`[Discovery] IA indisponível (${geminiErr.message || geminiErr}). Usando heurística local.`);
      }
    }

    const finalHeuristicCategories =
      heuristicCategories.length > 0
        ? heuristicCategories
        : [{ label: "Página Inicial / Todos os Produtos", url: finalTargetUrl }];

    res.json({
      categories: finalHeuristicCategories,
      detectedStoreType: "Detecção Automática de Links (Heurística)",
      suggestedSelectors: ["article[class*='product']", "div[class*='product-card']", "img"],
      explanation: "Mapeado analisando hiperlinks nativos que contêm identificadores padrão de e-commerce.",
    });
  } catch (err: any) {
    if (err instanceof UnsafeUrlError) {
      return res.status(400).json({ error: err.message });
    }
    console.error("[Discovery] Erro geral na API:", err);
    res.status(500).json({ error: "Erro interno no processo de mapeamento de estrutura." });
  }
});

// Dynamic Categories Parser API Endpoint (categorias só do link informado; SSRF-safe)
app.get("/api/categories", async (req, res) => {
  try {
    const { url } = req.query;

    if (!url) {
      return res.json({ categories: [] });
    }

    const targetUrl = String(url).trim();
    let validatedUrl: URL;
    try {
      validatedUrl = await validatePublicHttpUrl(targetUrl);
    } catch (secErr: any) {
      return res.status(400).json({ error: secErr.message || "URL inválida ou não permitida." });
    }

    const HEADERS = {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    };

    try {
      const { response, finalUrl } = await safeFetch(validatedUrl.href, { headers: HEADERS });
      if (!response.ok) {
        throw new Error(`Servidor respondeu com status ${response.status}`);
      }

      const html = await readResponseTextLimited(response, MAX_HTML_BYTES);
      const $ = cheerio.load(html);
      const crawledCategories: { label: string; url: string }[] = [];

      $("a").each((_, el) => {
        const a = $(el);
        const label = limparTexto(a.text());
        const href = a.attr("href");

        if (!href || !label || label.length < 3 || label.length > 40) return;
        const resolved = normalizarProductUrl(href, finalUrl);
        if (!resolved) return;

        const lowerAbsoluteUrl = resolved.toLowerCase();
        if (
          lowerAbsoluteUrl.includes("/carrinho") ||
          lowerAbsoluteUrl.includes("/cart") ||
          lowerAbsoluteUrl.includes("/login") ||
          lowerAbsoluteUrl.includes("/minha-conta") ||
          lowerAbsoluteUrl.includes("/institucional") ||
          lowerAbsoluteUrl.includes("/fale-conosco") ||
          lowerAbsoluteUrl.includes("/sobre-nos") ||
          lowerAbsoluteUrl.includes("/contato")
        ) {
          return;
        }

        const isCategoryPattern =
          lowerAbsoluteUrl.includes("/categoria") ||
          lowerAbsoluteUrl.includes("/category") ||
          lowerAbsoluteUrl.includes("/departamento") ||
          lowerAbsoluteUrl.includes("/collections") ||
          lowerAbsoluteUrl.includes("/produtos/") ||
          lowerAbsoluteUrl.includes("/shop/") ||
          Boolean(lowerAbsoluteUrl.match(/\/c\/\d+/)) ||
          lowerAbsoluteUrl.includes("/colecao");

        if (isCategoryPattern && !crawledCategories.some((c) => c.url === resolved)) {
          crawledCategories.push({
            label: label.charAt(0).toUpperCase() + label.slice(1),
            url: resolved,
          });
        }
      });

      if (crawledCategories.length > 0) {
        return res.json({ categories: crawledCategories.slice(0, 25) });
      }
      return res.json({ categories: [{ label: "Página Inicial", url: finalUrl }] });
    } catch (crawlErr: any) {
      if (crawlErr instanceof UnsafeUrlError) {
        return res.status(400).json({ error: crawlErr.message });
      }
      console.warn(`[Dynamic Categories] Falhou ao mapear ${targetUrl}:`, crawlErr.message);
      return res.json({ categories: [{ label: "Página Inicial", url: validatedUrl.href }] });
    }
  } catch (error) {
    console.error("Erro ao carregar categorias dinâmicas:", error);
    res.json({ categories: [] });
  }
});

// Dynamic zipped bundle compiled directly inside memory (with SSRF protection & item limits)
app.post("/api/scrape/download-zip", async (req, res) => {
  try {
    const { items } = req.body;
    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: "Nenhum produto informado para download do ZIP." });
    }

    const cappedItems = items.slice(0, MAX_ZIP_ITEMS);
    for (const item of cappedItems) {
      if (!item || typeof item.imageUrl !== "string" || !item.imageUrl.trim()) {
        return res.status(400).json({ error: "Item sem URL de imagem válida." });
      }
      try {
        await validatePublicHttpUrl(item.imageUrl.trim());
      } catch (secErr: any) {
        return res.status(400).json({ error: secErr.message || "URL de imagem não permitida." });
      }
    }

    const zip = new AdmZip();
    const usedFileNames = new Set<string>();
    const HEADERS = {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    };

    const chunkSize = 8;
    for (let i = 0; i < cappedItems.length; i += chunkSize) {
      const chunk = cappedItems.slice(i, i + chunkSize);
      await Promise.all(
        chunk.map(async (item: any, idx: number) => {
          if (!item || typeof item.imageUrl !== "string" || !item.imageUrl.trim()) return;
          try {
            const { response } = await safeFetch(item.imageUrl.trim(), { headers: HEADERS });
            if (!response.ok) return;

            const contentType = (response.headers.get("content-type") || "").toLowerCase();
            if (contentType && !contentType.startsWith("image/") && !contentType.includes("octet-stream")) {
              response.body?.cancel().catch(() => {});
              return;
            }

            const buffer = await readResponseBufferLimited(response, MAX_IMAGE_BYTES);
            if (buffer.length === 0) return;

            let safeName = String(item.name || "")
              .replace(/[^\w\s\-\u00C0-\u00FF]/gi, "")
              .replace(/\s+/g, "_")
              .slice(0, 80);
            if (!safeName || safeName.length < 3) {
              safeName = `produto_${i + idx + 1}`;
            }

            let extension = "jpg";
            try {
              const parsedUrl = new URL(item.imageUrl);
              const extMatch = parsedUrl.pathname.match(/\.(png|jpg|jpeg|webp|gif)/i);
              if (extMatch) extension = extMatch[1].toLowerCase();
            } catch {
              // fallback jpg
            }

            let fileName = `${safeName}.${extension}`;
            let counter = 2;
            while (usedFileNames.has(fileName)) {
              fileName = `${safeName}_${counter}.${extension}`;
              counter++;
            }
            usedFileNames.add(fileName);

            zip.addFile(fileName, buffer);
          } catch (err: any) {
            console.warn(`Erro ao baixar imagem para ZIP (${item.imageUrl}):`, err.message || err);
          }
        })
      );
    }

    if (usedFileNames.size === 0) {
      return res.status(422).json({ error: "Nenhuma imagem válida pôde ser baixada para gerar o arquivo ZIP." });
    }

    const zipBuffer = zip.toBuffer();
    res.set({
      "Content-Type": "application/zip",
      "Content-Disposition": "attachment; filename=imagens_coletadas.zip",
      "Content-Length": zipBuffer.length,
    });

    res.send(zipBuffer);
  } catch (err: any) {
    console.error("Erro ao gerar ZIP de mídias:", err);
    res.status(500).json({ error: "Falha ao empacotar imagens em ZIP." });
  }
});

// -----------------------------------------------------------------------------
// Servindo a Aplicação
// -----------------------------------------------------------------------------

async function startServer() {
  // Configuração do Vite Middleware no desenvolvimento
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    // Configurações para servir os estáticos compilados em produção
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
