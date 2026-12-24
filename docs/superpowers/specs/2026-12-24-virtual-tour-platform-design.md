# Plataforma de Passeio Virtual 360

**Data:** 2026-12-24
**Status:** Fase 1 implementada (com bolinhas e planta enviada)

## Decisões (24/12/2026)

- Só o criador usa o estúdio; clientes apenas visitam.
- Câmera: Samsung Gear 360.
- Sem domínio: ZIP publicado no site do cliente, via iframe.
- Por isso: sem login, sem Supabase, sem Vercel por enquanto. Onde o texto abaixo disser o contrário, vale esta seção.

## 1. Objetivo

Criar passeios virtuais navegáveis, a partir de fotos 360 ou planas, para lojas de shopping, restaurantes e casas à venda.

Dois públicos:

- **Criador:** envia fotos, monta, publica.
- **Visitante:** abre link, navega, sem login.

## 2. Funcionalidades

### 2.1 Fotos

- Upload múltiplo: JPG, PNG, WebP.
- Detecção de tipo: 360 (proporção 2:1), dual-fisheye (Gear 360, também 2:1, exige confirmação do usuário) ou plana.
- Dual-fisheye: converter com o shader atual (`converter.js`), com calibração salva e reaplicada em lote.
- Cada foto vira uma **cena** com nome (Sala, Cozinha, Varanda, Banheiro).
- Ajustes: ordem, foto inicial, ângulo inicial, horizonte, norte.
- Foto plana: não vira 360. Aparece no carrossel em tela de galeria, ou anexada a uma bolinha.
- Borrão manual de rostos, placas e documentos.

### 2.2 Navegação

- Setas no chão.
- Faixas no chão (botão largo com o nome do destino).
- Portas e botões flutuantes.
- Posicionamento por clique dentro da foto; destino escolhido numa lista.
- Opção de criar o link de volta automaticamente.
- Transição com fade, preservando a direção do olhar.

### 2.3 Bolinhas de informação

- Posicionadas em qualquer ponto da foto, incluindo as laterais.
- Conteúdo: título, texto, mini foto (ampliável), vídeo, link.
- Ações: WhatsApp, reservar mesa, comprar, agendar visita.
- Ícone e cor configuráveis.

### 2.4 HUD do visitante

```
┌──────────────────────────────────────────────┐
│ Nome do local · Sala          [⛶][♫][↗][?]  │
│                                     ┌──────┐ │
│                                     │planta│ │
│        foto 360 navegável           │  ▲   │ │
│     ●info                           └──────┘ │
│              ▲ Ir para Cozinha               │
│ [ Sala ][ Cozinha ][ Varanda ][ Banheiro ]  │
│ [−][+]  [giro automático]     [WhatsApp]     │
└──────────────────────────────────────────────┘
```

- Carrossel de miniaturas com nomes; destaca a cena atual.
- Minimapa: ponto atual, cone de visão, clique navega.
- Tela cheia, giroscópio no celular, giro automático, zoom, compartilhar.
- Esconder HUD para ver a foto limpa.

### 2.5 Planta e minimapa

Fotos sozinhas não produzem uma planta confiável. Três níveis:

1. **Enviar planta pronta** (imagem ou PDF) e arrastar um pino por cena. Fase 2.
2. **Desenhar no editor:** retângulos e polígonos por cômodo, portas, medidas opcionais; a miniatura da foto ajuda a identificar o cômodo. Fase 3.
3. **Rascunho automático:** usa as ligações entre cenas e o norte de cada foto para sugerir a disposição; o usuário corrige. Sem medidas reais. Fase 5.

A planta exporta em PNG e PDF. Ela é ilustrativa, não substitui planta técnica, e isso aparece no rodapé.

### 2.6 Modelos por segmento

| Modelo | Extras |
|---|---|
| Loja | vitrine, preço, link do produto, horário |
| Restaurante | cardápio, reserva, ambientes |
| Imóvel | preço, m², quartos, ficha, contato do corretor |

### 2.7 Publicação

- Link público, QR code, código para incorporar em site.
- Estados: rascunho, publicado, arquivado.
- Contagem de visitas, cenas mais vistas, cliques em contato.
- Marca própria (logo, cores); logo sobre o tripé (nadir).

## 3. Arquitetura

| Camada | Escolha | Motivo |
|---|---|---|
| Front-end | Vite + React + TypeScript | editor com muito estado |
| Visualizador | Photo Sphere Viewer 5.15 (MIT) | já traz tour, marcadores, galeria e mapa |
| Plugins | VirtualTour, Markers, Gallery, Map, Gyroscope, Autorotate | `Map` usa imagem; `Plan` usa GPS, não serve |
| Back-end | Supabase (Auth, Postgres, Storage) | sem servidor próprio |
| Hospedagem | Vercel | deploy por PR |

O conversor atual continua funcionando, como a ferramenta `/converter`. Hoje o repositório usa GitHub Pages; a mudança para Vercel inclui redirecionar o endereço antigo.

### 3.1 Dados

```
tours     (id, owner_id, slug, title, category, status, cover_scene_id, settings jsonb)
scenes    (id, tour_id, name, type: pano|flat, position, files jsonb,
           initial_yaw, initial_pitch, north_offset, plan_id, plan_x, plan_y)
links     (id, from_scene_id, to_scene_id, style: arrow|strip|door|button, yaw, pitch, label)
hotspots  (id, scene_id, yaw, pitch, icon, title, body, media jsonb, action jsonb)
plans     (id, tour_id, floor_name, image_path, shapes jsonb)
visits    (id, tour_id, scene_id, event, created_at)
```

RLS: dono lê e escreve o próprio tour; visitante lê apenas publicados; arquivos de rascunho ficam em bucket privado.

### 3.2 Processamento de imagem

No navegador, antes do upload:

- Gerar miniatura, versão 4096×2048 (celular) e versão completa.
- Remover EXIF, incluindo GPS.
- Tiles multirresolução só se o carregamento ficar lento (fase 5).

## 4. Fases

| Fase | Entrega | Pronto quando |
|---|---|---|
| 1. MVP | upload, cenas com nome, setas e faixas, carrossel, visualizador, salvar local, exportar ZIP | um passeio de 5 cômodos funciona no celular |
| 2. Publicar | login, nuvem, link público, bolinhas, planta enviada como minimapa | cliente abre pelo link |
| 3. Editor de planta | desenho de cômodos, vários andares, exportação | planta feita sem outra ferramenta |
| 4. Comercial | modelos por segmento, marca, QR, incorporar, estatísticas | primeiro cliente real |
| 5. Avançado | rascunho automático de planta, tiles, borrão automático, planos pagos | sob demanda |

## 5. Riscos

- **Privacidade (LGPD):** rostos e documentos em lojas e casas. Borrão e termo de autorização.
- **Peso:** fotos grandes travam celulares. Versão 4096 por padrão.
- **Costura do Gear 360:** emenda visível de perto. Manter câmera a mais de 1 m das paredes.
- **Custo:** armazenamento e tráfego crescem com clientes. Medir por tour.

## 6. Dicas de captura

- Tripé, altura 1,4–1,6 m.
- Uma foto por cômodo, mais uma em cada passagem.
- Mesma orientação da câmera em todas.
- Luzes acesas, fotógrafo fora do quadro.

## 7. Decisões em aberto

1. Uso próprio ou venda como serviço a outros fotógrafos?
2. Modelo exato da câmera (o conversor assume SM-C200)?
3. Domínio próprio?
4. Já existem plantas dos imóveis?

## 8. Fora do escopo

- Modelo 3D tipo "casa de boneca" (exige sensor de profundidade ou fotogrametria).
- Medições precisas.
- Aplicativo nativo (o PWA atende).
