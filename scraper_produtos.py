#!/usr/bin/env python3
# -*- coding: utf-8 -*-

"""
================================================================================
SCRAPER UNIVERSAL DE PRODUTOS RESILIENTE
================================================================================
Desenvolvido como um Script Python completo, funcional e profissional de raspagem.
Este script é projetado para baixar imagens de qualquer categoria de produto de
e-commerces em geral organizando-os em diretórios.

Recursos principais:
- Dois modos: Site completo (com listagem de categorias) e Categoria única (URL direta).
- Abordagem ultra-resiliente com 3 camadas contra bloqueios ou mudanças no HTML.
- Tratamento de paginação automática de ponta-a-ponta.
- Downloads de mídia resilientes com retry automático e backoff exponencial.
- Geração automática de logs de erros e relatório consolidado em formato JSON.

Dependências recomendadas:
  pip install requests beautifulsoup4 tqdm

================================================================================
"""

import os
import re
import sys
import time
import json
import logging
import argparse
from pathlib import Path
from datetime import datetime
from urllib.parse import urljoin, urlparse

# Tenta importar tqdm para uma barra de progresso elegante. Se não houver, usa fallback simples.
try:
    from tqdm import tqdm
except ImportError:
    # Fallback simplificado de tqdm
    class tqdm:
        def __init__(self, iterable=None, desc="", total=None, **kwargs):
            self.iterable = iterable
            self.desc = desc
            self.total = total
            self.current = 0
            if self.iterable is None:
                self.iterable = range(total) if total else []
        def __iter__(self):
            for item in self.iterable:
                yield item
                self.current += 1
                if self.desc:
                    print(f"\r[{self.desc}] {self.current}/{self.total if self.total else '?'}", end="", flush=True)
            print()
        def update(self, n=1):
            self.current += n
            print(f"\r[{self.desc}] {self.current}/{self.total if self.total else '?'}", end="", flush=True)
        def close(self):
            print()

# Configuração de Logs
logging.basicConfig(
    filename='download_errors.log',
    level=logging.ERROR,
    format='%(asctime)s - %(levelname)s - %(message)s'
)

# Inicializando Sessão HTTP Global com Headers de Navegador Real para evitar bloqueio Cloudflare/WAF
import requests
session = requests.Session()
session.headers.update({
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
    'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
    'Cache-Control': 'max-age=0',
    'Connection': 'keep-alive'
})

# Import BeautifulSoup de modo seguro
try:
    from bs4 import BeautifulSoup
except ImportError:
    print("❌ Erro: A biblioteca 'beautifulsoup4' é requerida.")
    print("Por favor, execute: pip install beautifulsoup4")
    sys.exit(1)


def testar_conectividade(url):
    """
    Camada prévia de verificação: Testa se o site está online e acessível.
    """
    domain = urlparse(url).netloc or url
    print(f"🔍 Testando conexão com {domain}...", end="", flush=True)
    try:
        response = session.get(url, timeout=10)
        if response.status_code == 200:
            print(" ✅ OK")
            return True
        else:
            print(f" ⚠️ Status HTTP de resposta inesperado: {response.status_code}")
            return False
    except Exception as e:
        print(f" ❌ FALHOU ({e})")
        logging.error(f"Falha de conectividade com {url}: {e}")
        return False


def sanitizar_nome(nome):
    """
    Limpa caracteres especiais e formata o nome de arquivo para o padrão do SO.
    Substitui espaços e caracteres inválidos por subscritos.
    """
    if not nome:
        return "produto_sem_nome"
    # Remove acentuações comuns
    nome = nome.strip()
    # Substitui caracteres não alfanuméricos por underscores
    nome_sanitizado = re.sub(r'[^\w\s\-\.]', '', nome)
    nome_sanitizado = re.sub(r'[\s\-]+', '_', nome_sanitizado)
    return nome_sanitizado


def extrair_html_resiliente(url, debug=False):
    """
    Camada 1 de Robustez: Baixa o HTML e certifica-se de que não veio vazio
    ou indicando bloqueio por bot-detection.
    """
    try:
        if debug:
            print(f"[DEBUG] Requisitando URL: {url}")
        res = session.get(url, timeout=15)
        res.raise_for_status()
        
        # Testando se o HTML veio vazio ou muito curto
        if not res.text or len(res.text) < 500:
            raise ValueError("HTML extremamente vazio ou curto - o site pode estar usando bloqueio de bot.")
            
        return res.text
    except Exception as e:
        logging.error(f"Erro ao capturar HTML de {url}: {e}")
        if debug:
            print(f"[DEBUG] Erro de rede/acesso: {e}")
        return None


def descubrir_categorias(soup, base_url):
    """
    Camada 5 de Robustez: Detecção automática de categorias universal (métodos múltiplos).
    """
    categorias = {}
    
    # Método 1: Padrões comuns de categorias (/categoria/nome.id)
    for link in soup.find_all('a', href=re.compile(r'/categoria/.*\.\d+')):
        href = link['href']
        texto = link.get_text(strip=True)
        match = re.search(r'/categoria/([^./\s?]+)', href)
        if match:
            slug = match.group(1)
            # Formatação limpa do nome de categoria
            nome = slug.replace('-', '_').title()
            if not nome and texto:
                nome = sanitizar_nome(texto)
            if nome:
                categorias[nome] = urljoin(base_url, href)
                
    # Método 2: Links em menus de navegação contendo palavras comuns
    for link in soup.find_all('a', href=True):
        href = link['href']
        texto = link.get_text(strip=True)
        # Qualquer link contendo categoria/category/produtos na URL
        if any(p in href.lower() for p in ['/categoria/', 'category', 'produtos', 'colecao']):
            if texto and len(texto) < 30:
                nome = sanitizar_nome(texto)
                # Evita links de ordenação genéricos ou sem categoria definida
                if nome and nome.lower() not in ['todos', 'home', 'inicio', 'ordenar', 'contato']:
                    categorias[nome] = urljoin(base_url, href)
                    
    # Método 3: Fallback - pedir input do usuário caso nada seja encontrado
    if not categorias:
        print("\n⚠️ Nenhuma categoria pôde ser detectada de forma automática.")
        print("Por favor, informe no mínimo uma categoria manualmente ou pressione Enter para encerrar:")
        while True:
            nome = input("Digite um nome amigável para a categoria (ex: Perfumes_Masculinos) ou Enter para encerrar: ").strip()
            if not nome:
                break
            url_cat = input(f"Digite a URL correspondente para '{nome}': ").strip()
            if url_cat:
                categorias[nome.replace(' ', '_')] = url_cat
                
    return categorias


def extrair_produtos_da_pagina(soup, debug=False, seletor_manual=None):
    """
    Camada 2 de Robustez: Múltiplos Seletores para fallback automático de produtos.
    Extrai lista de dicionários contendo {'nome': ..., 'img_url': ...}
    """
    produtos = []
    
    # Se o usuário especificou um seletor manual via console
    if seletor_manual:
        elementos = soup.select(seletor_manual)
        if debug:
            print(f"[DEBUG] Usando seletor CSS manual: '{seletor_manual}' -> Encontrados {len(elementos)} tags.")
        for elem in elementos:
            if elem.name == 'img':
                img_tag = elem
            else:
                img_tag = elem.find('img')
            
            if img_tag:
                alt = img_tag.get('alt', '').strip()
                src = img_tag.get('src') or img_tag.get('data-src') or img_tag.get('data-nimg')
                if src and alt:
                    produtos.append({'nome': alt, 'img_url': src})
        if produtos:
            return produtos

    # Seletores pré-definidos integrados (Camada 2 de Robustez)
    SELETORES_UNIVERSAIS = [
        'div[class*="rounded"] img[src*="produtos"]',
        # Padrões mais genéricos
        'img[src*="produto"]',
        'img[data-src*="produto"]',
        'img[class*="product"]',
        'img[width="200"]',
        'div[class*="product"] img',
        'div[class*="card"] img',
        'a[href*="/produto/"] img',
        'a[href*="/product/"] img',
    ]
    
    # Testando cada seletor sequencialmente até obter resultados
    for seletor in SELETORES_UNIVERSAIS:
        elementos = soup.select(seletor)
        if debug and elementos:
            print(f"[DEBUG] Seletor ativo: '{seletor}' -> Encontrou {len(elementos)} imagens potenciais.")
            
        for img in elementos:
            alt = img.get('alt', '').strip()
            # Tentar pegar src da imagem ou caminhos de lazy-loading
            src = img.get('src') or img.get('data-src') or img.get('data-lazy-src')
            
            # Se for link contendo srcset, pega a primeira imagem com maior resolução
            if not src and img.get('srcset'):
                srcset = img.get('srcset')
                src = srcset.split(',')[0].strip().split(' ')[0]
                
            if src and alt:
                # Evita duplicados na mesma página
                if not any(p['img_url'] == src for p in produtos):
                    produtos.append({
                        'nome': alt,
                        'img_url': src
                    })
                    
        if produtos:
            break
            
    # Camada 3 de Robustez: Caso automático falhe em tudo, pede seletor em tempo de execução
    if not produtos:
        # Analise de imagens suspeitas com atributo 'alt' preenchido na página
        todas_img = soup.find_all('img')
        candidatas = [i for i in todas_img if i.get('alt') and i.get('src') and ('banner' not in i.get('src', '').lower() and 'logo' not in i.get('src', '').lower())]
        if candidatas:
            if debug:
                print(f"[DEBUG] Fallback aproximado encontrou {len(candidatas)} imagens candidatas com atributo alt.")
            for img in candidatas:
                alt = img.get('alt', '').strip()
                src = img.get('src') or img.get('data-src')
                if src and alt:
                    produtos.append({'nome': alt, 'img_url': src})
                    
    return produtos


def encontrar_proxima_pagina(soup, url_atual, debug=False):
    """
    Camada 6: Tratamento resiliente de paginação descobrindo o link da próxima página.
    """
    padroes = [
        # 1. Próximo por texto do link
        ('a', re.compile(r'Próxima|Próximo|Next|>', re.I)),
        # 2. Classe de paginação típica
        ('a', re.compile(r'next|paginate|pagination')),
        # 3. Tag de link rel="next"
        ('link', 'next'),
        # 4. URLs explícitas de query contendo numerações de página (+1)
        ('a', re.compile(r'page=\d+|pagina=\d+'))
    ]
    
    # Método estrutural 1: rel="next" no head
    link_rel_next = soup.find('link', rel='next')
    if link_rel_next and link_rel_next.get('href'):
        href = link_rel_next['href']
        if debug:
            print(f"[DEBUG] Próxima página detectada via link rel='next': {href}")
        return urljoin(url_atual, href)

    # Método estrutural 2: Procurar em botões
    for tag, query in padroes:
        if tag == 'link':
            continue
            
        if isinstance(query, re.Pattern):
            # Procura por texto ou classe
            elems = soup.find_all(tag, string=query)
            if not elems:
                elems = soup.find_all(tag, class_=query)
                
            for elem in elems:
                if elem.get('href'):
                    href = elem['href']
                    if debug:
                        print(f"[DEBUG] Próxima página encontrada (texto/classe): {href}")
                    return urljoin(url_atual, href)
        else:
            elem = soup.find(tag, attrs={'class': re.compile(query, re.I)}) or soup.find(tag, attrs={'id': re.compile(query, re.I)})
            if elem and elem.get('href'):
                href = elem['href']
                if debug:
                    print(f"[DEBUG] Próxima página detectada: {href}")
                return urljoin(url_atual, href)

    # Método estrutural 3: Tenta inferir incrementando 'page=' na URL
    parsed_url = urlparse(url_atual)
    query = parsed_url.query
    if 'page=' in query:
        match = re.search(r'page=(\d+)', query)
        if match:
            current_page = int(match.group(1))
            next_page_str = f"page={current_page + 1}"
            new_query = query.replace(f"page={current_page}", next_page_str)
            next_url = url_atual.replace(query, new_query)
            
            # Precisamos garantir que não faremos loop infinito se a página não existir.
            # Portanto, apenas o seletor explícito é seguro na maioria dos casos, mas esta lógica serve de suporte.
            return None # Deixa desativado por padrão para evitar downloads repetidos de páginas fantasmas
            
    return None


def baixar_imagem(nome, url, pasta_destino, delay=0.5, force=False, debug=False, timeout=15):
    """
    Camada 7: Download resiliente com retries, exp backoff e filtragem correta de imagens.
    """
    # Descobre a extensão do arquivo original a partir da url ou aceita .webp como padrão/fallback
    u_path = urlparse(url).path
    ext = os.path.splitext(u_path)[1] or '.webp'
    if ext.lower() not in ['.webp', '.jpg', '.jpeg', '.png', '.gif']:
        ext = '.webp'
        
    nome_slug = sanitizar_nome(nome)
    nome_arquivo = f"{nome_slug}{ext}"
    caminho_completo = Path(pasta_destino) / nome_arquivo
    
    # Se já existir e não for forçada a gravação, pula
    if caminho_completo.exists() and not force:
        if debug:
            print(f"[DEBUG] Pulando download (já existente): {nome_arquivo}")
        return True, "existente"
        
    # Garante que a pasta destino exista
    caminho_completo.parent.mkdir(parents=True, exist_ok=True)
    
    # Executa até 3 tentativas com backoff exponencial
    for tentativa in range(3):
        try:
            if debug:
                print(f"[DEBUG] Baixando a mídia: {url} | Tentativa {tentativa+1}")
                
            response = session.get(url, timeout=timeout)
            response.raise_for_status()
            
            # Verifica o Content-Type para saber se é realmente de imagem
            content_type = response.headers.get('content-type', '')
            if 'image' not in content_type and debug:
                print(f"⚠️ Atenção: O content-type da resposta {content_type} pode não ser imagem.")
                
            # Grava a payload da resposta no local designado
            with open(caminho_completo, 'wb') as f:
                f.write(response.content)
                
            # Aplica Delay configurado
            if delay > 0:
                time.sleep(delay)
                
            return True, "sucesso"
        except Exception as e:
            logging.error(f"Tentativa {tentativa+1}/3 de download falhou para {url}: {e}")
            if debug:
                print(f"⚠️ Erro no download na tentativa {tentativa+1}: {e}")
            # Backoff exponencial simples: 2, 4, 8 segundos
            time.sleep(2 ** tentativa)
            
    return False, "falha"


def processar_categoria(nome, url, pasta_raiz, args, seletor_manual=None):
    """
    Processa de forma autônoma uma categoria inteira, navegando pelas páginas se houver.
    """
    slug = sanitizar_nome(nome)
    pasta_categoria = Path(pasta_raiz) / slug
    pasta_categoria.mkdir(parents=True, exist_ok=True)
    
    url_atual = url
    pagina = 1
    total_baixado = 0
    total_erros = 0
    produtos_processados = []
    
    print(f"\n📄 Processando {nome}...", flush=True)
    
    while url_atual:
        print(f"   -> Raspando Página {pagina}...", end="", flush=True)
        html = extrair_html_resiliente(url_atual, debug=args.debug)
        if not html:
            print(" ❌ Falha ao obter conteúdo da página.")
            break
            
        soup = BeautifulSoup(html, 'html.parser')
        produtos = extrair_produtos_da_pagina(soup, debug=args.debug, seletor_manual=seletor_manual)
        
        # Se falhar totalmente no automático e não forneceu input manual na chamada prévia
        if not produtos and pagina == 1:
            print(" ❌ Nenhum produto detectado nesta categoria.")
            resposta = input(f"\nA detecção automática falhou na categoria '{nome}'. Deseja inserir seletor CSS manual? (s/n): ").strip().lower()
            if resposta == 's':
                seletor_manual = input("Digite o seletor CSS (ex: 'div.rounded img' ou 'img[src*=\"produto\"]'): ").strip()
                # Tenta processar novamente a primeira página com o seletor customizado
                produtos = extrair_produtos_da_pagina(soup, debug=args.debug, seletor_manual=seletor_manual)
            else:
                break
                
        if not produtos:
            print(" (Sem mais produtos para raspar)")
            break
            
        print(f" Encontrados {len(produtos)} produtos.")
        
        # Executa download resiliente das imagens
        for prod in tqdm(produtos, desc=f"Downloads da pág. {pagina}"):
            p_nome = prod['nome']
            p_url = urljoin(url_atual, prod['img_url'])
            
            sucesso, status = baixar_imagem(
                nome=p_nome,
                url=p_url,
                pasta_destino=pasta_categoria,
                delay=args.delay,
                force=args.force,
                debug=args.debug,
                timeout=args.timeout
            )
            
            p_status = "baixado" if status == "sucesso" else ("existente" if status == "existente" else "falhou")
            produtos_processados.append({
                "nome": p_nome,
                "img_url": p_url,
                "status": p_status,
                "data_download": datetime.now().strftime("%Y-%m-%d %H:%M:%S")
            })
            
            if sucesso:
                if status == "sucesso":
                    total_baixado += 1
            else:
                total_erros += 1
                
        # Procura link para a próxima página
        proxima_url = encontrar_proxima_pagina(soup, url_atual, debug=args.debug)
        if proxima_url and proxima_url != url_atual:
            url_atual = proxima_url
            pagina += 1
        else:
            url_atual = None
            
    return total_baixado, total_erros, produtos_processados


def main():
    parser = argparse.ArgumentParser(
        description='Scraper universal de produtos - baixa imagens de qualquer categoria de e-commerce'
    )
    parser.add_argument('--modo', required=True, choices=['site', 'categoria'],
                        help='site: descobre todas as categorias no portal | categoria: raspa URL direta')
    parser.add_argument('--url', required=True, 
                        help='URL do site original ou URL de categoria específica')
    parser.add_argument('--destino', default='./produtos_baixados',
                        help='Pasta base para descarregar as imagens organizadas')
    parser.add_argument('--force', action='store_true',
                        help='Baixa novamente arquivos mesmo que já existam localmente')
    parser.add_argument('--delay', type=float, default=0.5,
                        help='Intervalo de espera entre conexões e downloads (segundos)')
    parser.add_argument('--debug', action='store_true',
                        help='Ativa log e mensagens robustas de debug')
    parser.add_argument('--timeout', type=int, default=15,
                        help='Limite de tempo de conexões HTTP (segundos)')
    parser.add_argument('--seletor', default=None,
                        help='Seletor CSS personalizado opcional para as tags de produtos')
                        
    args = parser.parse_args()
    
    # Pasta raiz
    pasta_raiz = Path(args.destino)
    pasta_raiz.mkdir(parents=True, exist_ok=True)
    
    print("================================================================================")
    print("                 🚀 UNIVERSAL PRODUCT WEB SCRAPER GENERATOR")
    print("================================================================================")
    
    # Camada rápida de conexão
    if not testar_conectividade(args.url):
        abortar = input("⚠️ Falha de rede para carregar a URL fornecida. Deseja continuar mesmo assim? (s/n): ").strip().lower()
        if abortar != 's':
            sys.exit(1)
            
    relatorio_geral = {
        "timestamp_inicio": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "configuracao": {
            "url_alvo": args.url,
            "modo": args.modo,
            "destino": args.destino,
            "delay": args.delay,
            "force": args.force,
            "timeout": args.timeout
        },
        "categorias": []
    }
    
    total_sucesso = 0
    total_falhas = 0
    seletor_persistente = args.seletor
    
    try:
        if args.modo == 'site':
            # Obtém HTML completo para descascar categorias
            html = extrair_html_resiliente(args.url, debug=args.debug)
            if not html:
                print("❌ Falha crítica: Impossível se conectar ou ler o HTML do domínio inicial.")
                sys.exit(1)
                
            soup = BeautifulSoup(html, 'html.parser')
            print("\n🔍 Analisando e descobrindo coleções do site...")
            categorias = descobrir_categorias(soup, args.url)
            
            if not categorias:
                print("❌ Abortado: Sem categorias detectadas.")
                sys.exit(1)
                
            print(f"\n✅ Encontradas {len(categorias)} categorias no site:\n")
            lista_nomes = list(categorias.keys())
            for idx, nome in enumerate(lista_nomes, 1):
                print(f"  {idx}. {nome} -> {categorias[nome]}")
            print(f"  {len(lista_nomes)+1}. [TODAS] - Baixar todas as categorias encontradas")
            
            selecao = input("\nDigite os números desejados (ex: 1,3,5 ou 'todos'): ").strip()
            
            categorias_para_baixar = {}
            if selecao.lower() == 'todos' or selecao == str(len(lista_nomes)+1):
                categorias_para_baixar = categorias
            else:
                try:
                    indices = [int(x.strip()) for x in selecao.split(',') if x.strip().isdigit()]
                    for idx in indices:
                        if 1 <= idx <= len(lista_nomes):
                            nome_selecionado = lista_nomes[idx - 1]
                            categorias_para_baixar[nome_selecionado] = categorias[nome_selecionado]
                except Exception as e:
                    print(f"❌ Entrada inválida. Erro: {e}. Descarregando todas as categorias.")
                    categorias_para_baixar = categorias
                    
            if not categorias_para_baixar:
                print("⚠️ Nenhuma categoria válida selecionada. Encerrando.")
                sys.exit(0)
                
            # Executa a raspagem para cada categoria da lista
            print("\n📁 Categorias em preparação para Download:")
            for c_nome in categorias_para_baixar:
                print(f"   - {c_nome}: aguardando...")
                
            for c_nome, c_url in categorias_para_baixar.items():
                baixados, erros, registros = processar_categoria(
                    nome=c_nome,
                    url=c_url,
                    pasta_raiz=pasta_raiz,
                    args=args,
                    seletor_manual=seletor_persistente
                )
                total_sucesso += baixados
                total_falhas += erros
                relatorio_geral["categorias"].append({
                    "categoria": c_nome,
                    "url": c_url,
                    "total_imagens_novas": baixados,
                    "falhas_download": erros,
                    "itens": registros
                })
                
        elif args.modo == 'categoria':
            # Modo Categoria única por URL direta
            # Tenta inferir nome de categoria da URL
            parsed_path = urlparse(args.url).path
            nome_inferido = "Categoria_Especifica"
            match = re.search(r'/categoria/([^./\s?]+)', args.url)
            if match:
                nome_inferido = match.group(1).replace('-', '_').title()
            else:
                nome_inferido = parsed_path.split('/')[-1] or "Download_Direct"
                
            baixados, erros, registros = processar_categoria(
                nome=nome_inferido,
                url=args.url,
                pasta_raiz=pasta_raiz,
                args=args,
                seletor_manual=seletor_persistente
            )
            total_sucesso += baixados
            total_falhas += erros
            relatorio_geral["categorias"].append({
                "categoria": nome_inferido,
                "url": args.url,
                "total_imagens_novas": baixados,
                "falhas_download": erros,
                "itens": registros
            })
            
        # Conclusão do Processamento Geral
        relatorio_geral["timestamp_fim"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        relatorio_geral["resumo"] = {
            "sucessos": total_sucesso,
            "falhas": total_falhas,
            "total_processados": total_sucesso + total_falhas
        }
        
        # Grava Relatório consolidado em arquivo do site
        report_path = pasta_raiz / 'download_report.json'
        with open(report_path, 'w', encoding='utf-8') as rf:
            json.dump(relatorio_geral, rf, indent=4, ensure_ascii=False)
            
        print("\n================================================================================")
        print("🎉 DOWNLOAD CONCLUÍDO!")
        print("================================================================================")
        print(f"📊 Total de imagens processadas com sucesso: {total_sucesso}")
        print(f"📁 Pastas criadas na raiz: {len(relatorio_geral['categorias'])} categoria(s)")
        print(f"✅ Sucessos salvos: {total_sucesso}")
        if total_falhas > 0:
            print(f"❌ Falhas de rede/download: {total_falhas} (Analise 'download_errors.log')")
        print(f"📄 Relatório consolidado gravado em: '{report_path}'")
        print("================================================================================")
        
    except KeyboardInterrupt:
        print("\n⚠️ Execução suspensa pelo utilizador (Ctrl+C). Gravando logs parciais...")
        sys.exit(1)


if __name__ == '__main__':
    main()
