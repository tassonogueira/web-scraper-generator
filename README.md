# 🕸️ Web Scraper Generator

> Extraia produtos de lojas virtuais — nome, preço e imagem — com paginação automática, deduplicação e exportação pronta para uso.

## 🚀 Demo ao vivo

**Teste agora:** https://web-scraper-generator.onrender.com

> A demo roda no plano gratuito do Render e pode levar ~50 segundos para acordar na primeira visita.

## O que faz

O **Web Scraper Generator** analisa uma loja virtual em três passos guiados:

1. **Analisar site** — detecta a estrutura e as categorias da loja.
2. **Configurar extração** — escolha categoria, limite de páginas e campos.
3. **Capturar produtos** — coleta nome, preço e imagem de cada produto, com progresso em tempo real.

Ao final, exporte o resultado em **CSV**, **JSON** ou **SQL**, ou gere um script Python equivalente (`scraper_produtos.py`) para rodar localmente.

## Funcionalidades

- Paginação automática com parada inteligente (sem produtos novos, sem loop)
- Deduplicação por URL do produto e filtro de logos/ícones
- Preços e imagens reais dos produtos
- Exportação CSV / JSON / SQL
- Script Python gerado para uso offline

## Segurança

- Proteção **SSRF**: apenas URLs públicas http/https; localhost, IPs privados/reservados e redirects para esses endereços são bloqueados
- Timeout por requisição e limites de páginas/itens
- Nenhum segredo no código — chaves apenas via variáveis de ambiente (veja `.env.example`)
- Respeite os Termos de Uso e o `robots.txt` dos sites analisados

## Tecnologias

- React 19 + TypeScript + Vite
- Express + Cheerio (extração no servidor)
- Tailwind CSS

## Como rodar localmente

```bash
npm install
cp .env.example .env   # opcional: GEMINI_API_KEY
npm run dev
```

Acesse `http://localhost:3000`.

## Deploy

O repositório inclui `render.yaml` para deploy no Render (plano gratuito):

```bash
npm install && npm run build
npm start
```

## Autor

Desenvolvido por **Antônio Nogueira** ([@tassonogueira](https://github.com/tassonogueira)).
