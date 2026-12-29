# ZOLADI Barcode Generator

Website local para criação e preparação de etiquetas com códigos de barras.

## Requisitos
- Node.js LTS
- VS Code (recomendado)

## Instalação
```powershell
npm install
npm run dev
```
Abra o endereço indicado pelo Vite (normalmente `http://localhost:5173`).

## Compilar para produção
```powershell
npm run build
npm run preview
```

## Funcionalidades nesta versão 0.2.0
- Página institucional com slideshow e interface responsiva.
- Área de trabalho com gerador e pré-visualização SVG.
- Validação matemática EAN-13 e EAN-8 e suporte Code 128.
- Geração de sequência interna demonstrativa com prefixo 200.
- Histórico local no navegador.
- Descrição do produto no topo da etiqueta.
- Exportação de PDF construído com comandos vetoriais (texto e rectângulos), sem converter as barras para PNG/JPEG.
- Folha A4 com grelha de 3 colunas × 8 linhas e rolo térmico de 50 × 30 mm.
- Opção de linhas de corte, preço e lote/validade.

## Impressão e scanners
- Imprimir a 100% / tamanho real; desativar “Ajustar à página”.
- Confirmar que a impressora está configurada para o suporte e dimensões selecionados.
- Fazer testes com o scanner e impressora reais antes de produção.
- A validação matemática confirma a estrutura do código, mas não certifica a leitura física.

## Nota sobre códigos internos
A sequência com prefixo `200` é apenas uma estratégia local de demonstração. Não representa atribuição GS1 nem garante unicidade entre empresas/instalações. Antes da utilização comercial, confirmar a política de numeração e compatibilidade com o software de caixa/stock.
