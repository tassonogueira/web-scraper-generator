export interface ScraperConfig {
  baseUrl: string;
  modo: "site" | "categoria";
  destino: string;
  force: boolean;
  delay: number;
  timeout: number;
  seletorManual: string;
  debug: boolean;
  maxPages?: number;
}

export type FileKey = "scraper_produtos.py" | "requirements.txt" | "README.md";

export interface FileData {
  name: string;
  content: string;
  language: "python" | "text" | "markdown";
}

export interface GroundingMetadata {
  explanation: string;
  adaptedSelectors: string[];
  customScriptSnippet: string;
  recommendedAttributes: {
    altSource: string;
    imgSource: string;
  };
  pythonSelectorsArray: string;
}

export interface ConsoleLogLine {
  text: string;
  type: "info" | "success" | "warning" | "error" | "code" | "title" | "progress";
  percentage?: number;
}
