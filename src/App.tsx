import { useEffect, useMemo, useRef, useState } from "react";
  import BatchManager from "./BatchManager";
  import type { ReactNode } from "react";
  import JsBarcode from "jsbarcode";
  import {
    ArrowRight, Barcode, Boxes, Camera, Check, ChevronLeft, ChevronRight,
    CircleHelp, Clock3, Download, FileSpreadsheet, Grid2X2, History,
    Layers3, Menu, Package, Printer, ScanLine, Settings2,
    ShieldCheck, Sparkles, Star, Tag, WandSparkles, X
  } from "lucide-react";

  type Page = "home" | "generator" | "import" | "library" | "print" | "scanner" | "history" | "settings";
  type Format = "EAN13" | "EAN8" | "CODE128" | "CODE128-4";
  type PrintMode = "A4" | "THERMAL";

  const slides = [
    {
      eyebrow: "IDENTIFICAÇÃO INTELIGENTE",
      title: "Cada produto merece\numa identificação precisa.",
      body: "Crie códigos de barras, organize produtos e prepare etiquetas profissionais numa experiência simples e poderosa.",
      accent: "Precisão em cada linha."
    },
    {
      eyebrow: "PRODUÇÃO EM ESCALA",
      title: "Centenas de etiquetas.\nUm único fluxo de trabalho.",
      body: "Prepare a sua operação para importação em lote, modelos de impressão e exportação de documentos.",
      accent: "Menos tarefas repetitivas."
    },
    {
      eyebrow: "QUALIDADE DE IMPRESSÃO",
      title: "Do ecrã ao papel,\ncom nitidez vetorial.",
      body: "A qualidade do código começa na geração correta, nas dimensões certas e numa impressão sem redimensionamento indevido.",
      accent: "Feito para trabalhar a sério."
    }
  ];

  const menuItems: { id: Page; label: string; icon: typeof Barcode; group: string }[] = [
    { id: "generator", label: "Gerador", icon: Barcode, group: "TRABALHO" },
    { id: "import", label: "Importação em lote", icon: FileSpreadsheet, group: "TRABALHO" },
    { id: "library", label: "Biblioteca de produtos", icon: Package, group: "GESTÃO" },
    { id: "print", label: "Etiquetas e impressão", icon: Printer, group: "GESTÃO" },
    { id: "scanner", label: "Testar leitura", icon: Camera, group: "FERRAMENTAS" },
    { id: "history", label: "Histórico", icon: History, group: "FERRAMENTAS" },
    { id: "settings", label: "Definições", icon: Settings2, group: "SISTEMA" }
  ];

  function eanCheckDigit(base: string) {
    if (!/^\d{12}$/.test(base)) {
      throw new Error("A base EAN-13 deve conter 12 algarismos.");
    }

    const sum = [...base].reduce(
      (total, digit, index) =>
        total + Number(digit) * (index % 2 === 0 ? 1 : 3),
      0
    );

    return String((10 - (sum % 10)) % 10);
  }

  function isValidEan13(value: string) {
    return /^\d{13}$/.test(value) &&
      eanCheckDigit(value.slice(0, 12)) === value[12];
  }

  function isValidEan8(value: string) {
    if (!/^\d{8}$/.test(value)) return false;

    const digits = [...value].map(Number);

    const sum = digits.slice(0, 7).reduce(
      (total, digit, index) =>
        total + digit * (index % 2 === 0 ? 3 : 1),
      0
    );

    return String((10 - (sum % 10)) % 10) === value[7];
  }

  // Converte o formato interno para o formato aceite pelo JsBarcode.
  function getJsBarcodeFormat(format: Format) {
    return format === "CODE128-4" ? "CODE128" : format;
  }

  function pdfText(value: string) {
    return value
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^\x20-\x7E]/g, "?")
      .replace(/([\\()])/g, "\\$1");
  }

  function buildVectorPdf(
    pages: string[],
    pageWidth: number,
    pageHeight: number
  ) {
    const objects: string[] = [];

    const add = (value: string) => {
      objects.push(value);
      return objects.length;
    };

    const catalogId = add("");
    const pagesId = add("");

    const fontId = add(
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"
    );

    const pageIds: number[] = [];

    pages.forEach(stream => {
      const streamId = add(
        `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
      );

      const pageId = add(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${pageWidth.toFixed(2)} ${pageHeight.toFixed(2)}] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${streamId} 0 R >>`
      );

      pageIds.push(pageId);
    });

    objects[catalogId - 1] =
      `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;

    objects[pagesId - 1] =
      `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;

    let pdf = "%PDF-1.4\n%ZOLADI\n";
    const offsets = [0];

    objects.forEach((object, index) => {
      offsets.push(pdf.length);
      pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    });

    const xref = pdf.length;

    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;

    offsets.slice(1).forEach(offset => {
      pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
    });

    pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xref}\n%%EOF`;

    return new Blob([pdf], { type: "application/pdf" });
  }


  function Brand({ compact = false }: { compact?: boolean }) {
    return (
      <div className={`brand ${compact ? "brand-compact" : ""}`}>
        <div className="brand-mark">
          <img
            src="/zoladi-logo.png"
            alt="Logótipo ZOLADI"
            className="brand-logo"
          />
        </div>

        <div className="brand-copy">
          <strong>ZOLADI</strong>
          <span>BARCODE GENERATOR</span>
        </div>
      </div>
    );
  }

  function App() {
    const [page, setPage] = useState<Page>("home");
    const [slide, setSlide] = useState(0);
    const [mobileMenu, setMobileMenu] = useState(false);

    const [description, setDescription] = useState("MORANGO KG");
    const [code, setCode] = useState("8907821219319");
    const [format, setFormat] = useState<Format>("EAN13");

    const [quantity, setQuantity] = useState(1);
    const [printMode, setPrintMode] = useState<PrintMode>("A4");
    const [cutLines, setCutLines] = useState(true);

    const [priceEnabled, setPriceEnabled] = useState(false);
    const [price, setPrice] = useState("");

    const [batchEnabled, setBatchEnabled] = useState(false);
    const [batch, setBatch] = useState("");

    const [message, setMessage] = useState("");

    const barcodeRef = useRef<SVGSVGElement | null>(null);

    const [saved, setSaved] = useState<string[]>(() => {
      try {
        return JSON.parse(localStorage.getItem("zoladi-history") || "[]");
      } catch {
        return [];
      }
    });

    useEffect(() => {
      if (page !== "home") return;

      const timer = window.setInterval(
        () => setSlide(current => (current + 1) % slides.length),
        5500
      );

      return () => window.clearInterval(timer);
    }, [page]);

    const validation = useMemo(() => {
      const value = code.trim();

      if (!value) {
        return {
          valid: false,
          text: "Introduza um código para pré-visualizar."
        };
      }

      if (format === "EAN13") {
        return isValidEan13(value)
          ? {
              valid: true,
              text: "EAN-13 válido: dígito verificador correto."
            }
          : {
              valid: false,
              text: "EAN-13 inválido. São necessários 13 algarismos e um dígito verificador correto."
            };
      }

      if (format === "EAN8") {
        return isValidEan8(value)
          ? {
              valid: true,
              text: "EAN-8 válido: dígito verificador correto."
            }
          : {
              valid: false,
              text: "EAN-8 inválido. São necessários 8 algarismos e um dígito verificador correto."
            };
      }

      // Code 128 específico: exatamente quatro algarismos.
      if (format === "CODE128-4") {
        return /^\d{4}$/.test(value)
          ? {
              valid: true,
              text: "Code 128 de 4 dígitos válido."
            }
          : {
              valid: false,
              text: "Este formato exige exatamente 4 algarismos, por exemplo 0001."
            };
      }

      return /^[\x20-\x7E]+$/.test(value)
        ? {
            valid: true,
            text: "Caracteres compatíveis com Code 128."
          }
        : {
            valid: false,
            text: "Code 128 aceita caracteres ASCII imprimíveis neste gerador."
          };
    }, [code, format]);

    // GERAÇÃO E PRÉ-VISUALIZAÇÃO DO CÓDIGO DE BARRAS
    useEffect(() => {
      const svg = barcodeRef.current;

      if (!svg) return;

      svg.replaceChildren();

      if (!validation.valid || !code.trim()) return;

      try {
        JsBarcode(svg, code.trim(), {
          format: getJsBarcodeFormat(format),
          lineColor: "#000000",
          background: "#FFFFFF",
          width: 2,
          height: 80,
          margin: 10,
          displayValue: true,
          font: "Arial",
          fontSize: 15,
          textMargin: 5,
          textAlign: "center"
        });

        svg.setAttribute("role", "img");
        svg.setAttribute(
          "aria-label",
          `Código de barras ${code.trim()}`
        );
      } catch (error) {
        console.error("Erro ao gerar código de barras:", error);
        svg.replaceChildren();
      }
    }, [code, format, validation.valid]);

    function generateInternalCode() {
      // Sequência independente para Code 128 de 4 dígitos.
      if (format === "CODE128-4") {
        const currentSequence = Number(
          localStorage.getItem("zoladi-sequence-4") || "0"
        );

        if (
          !Number.isInteger(currentSequence) ||
          currentSequence < 0
        ) {
          setMessage("A sequência de 4 dígitos está inválida.");
          return;
        }

        if (currentSequence >= 9999) {
          setMessage("Limite de 9999 códigos de 4 dígitos atingido.");
          return;
        }

        const nextSequence = currentSequence + 1;
        const newCode = String(nextSequence).padStart(4, "0");

        localStorage.setItem(
          "zoladi-sequence-4",
          String(nextSequence)
        );

        setCode(newCode);
        setMessage(`Código interno ${newCode} gerado com sucesso.`);
        return;
      }

      // Mantém a geração EAN-13 original.
      const sequence =
        Number(localStorage.getItem("zoladi-sequence") || "0") + 1;

      if (sequence > 999999999) {
        setMessage("Limite da sequência interna atingido.");
        return;
      }

      localStorage.setItem("zoladi-sequence", String(sequence));

      const base = "200" + String(sequence).padStart(9, "0");

      setFormat("EAN13");
      setCode(base + eanCheckDigit(base));

      setMessage(
        "Código interno gerado. Confirme se o prefixo e a utilização são adequados à sua operação."
      );
    }

    function exportVectorPdf() {
      if (!validation.valid) {
        setMessage("Corrija o código antes de exportar o PDF.");
        return;
      }

      if (!description.trim()) {
        setMessage("Introduza a descrição do produto.");
        return;
      }

      try {
        const source = document.createElementNS(
          "http://www.w3.org/2000/svg",
          "svg"
        );

        JsBarcode(source, code.trim(), {
          format: getJsBarcodeFormat(format),
          lineColor: "#000000",
          background: "#FFFFFF",
          width: 2,
          height: 80,
          margin: 0,
          displayValue: false
        });

        const viewBox = source.viewBox.baseVal;

        const bars = Array.from(
          source.querySelectorAll("rect")
        ).filter(rect => {
          const width = Number(rect.getAttribute("width"));
          const height = Number(rect.getAttribute("height"));

          const fill = (
            rect.getAttribute("fill") || "#000000"
          ).toLowerCase();

          return width > 0 && height > 0 && fill !== "#ffffff";
        });

        if (!bars.length || !viewBox.width || !viewBox.height) {
          throw new Error(
            "Não foi possível construir as barras vetoriais."
          );
        }

        const moduleUnit = Math.min(
          ...bars
            .map(rect => Number(rect.getAttribute("width") || 0))
            .filter(width => width > 0)
        );

        const quietLeft =
          moduleUnit *
          (format === "EAN13" ? 11 : format === "EAN8" ? 7 : 10);

        const quietRight =
          moduleUnit *
          (format === "EAN13" || format === "EAN8" ? 7 : 10);

        const copies = Math.max(1, Math.min(10000, quantity));
        const pages: string[] = [];

        const mm = (value: number) => value * 72 / 25.4;

        const descriptionText = pdfText(
          description.trim().toUpperCase()
        );

        const extras = [
          priceEnabled && price ? `${pdfText(price)} Kz` : "",
          batchEnabled && batch ? pdfText(batch) : ""
        ].filter(Boolean).join("   ");

        const drawLabel = (
          xMm: number,
          yMm: number,
          wMm: number,
          hMm: number,
          pageHeightPt: number
        ) => {
          const x = mm(xMm);
          const top = mm(yMm);
          const w = mm(wMm);
          const h = mm(hMm);
          const y = pageHeightPt - top - h;

          let stream = "0 G 0 g\n";

          if (cutLines) {
            stream +=
              `0.35 w 0.75 G ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S 0 G\n`;
          }

          const titleSize = Math.max(
            6,
            Math.min(
              10,
              wMm * 0.16,
              (w - mm(6)) /
                Math.max(1, descriptionText.length * 0.52)
            )
          );

          stream +=
            `BT /F1 ${titleSize.toFixed(2)} Tf ${(x + w / 2 - descriptionText.length * titleSize * 0.25).toFixed(2)} ${(y + h - mm(4.2)).toFixed(2)} Td (${descriptionText}) Tj ET\n`;

          const maxBarW = w - mm(5.5);
          const maxBarH = h * 0.58;

          const totalBarcodeWidth =
            viewBox.width + quietLeft + quietRight;

          const scale = Math.min(
            maxBarW / totalBarcodeWidth,
            maxBarH / viewBox.height
          );

          const bx =
            x +
            (w - totalBarcodeWidth * scale) / 2 +
            quietLeft * scale;

          const by = y + h * 0.23;

          bars.forEach(rect => {
            const rx =
              bx + Number(rect.getAttribute("x") || 0) * scale;

            const ry =
              by +
              (
                viewBox.height -
                Number(rect.getAttribute("y") || 0) -
                Number(rect.getAttribute("height") || 0)
              ) * scale;

            const rw =
              Number(rect.getAttribute("width") || 0) * scale;

            const rh =
              Number(rect.getAttribute("height") || 0) * scale;

            stream +=
              `${rx.toFixed(3)} ${ry.toFixed(3)} ${rw.toFixed(3)} ${rh.toFixed(3)} re f\n`;
          });

          const codeSize = Math.max(
            6,
            Math.min(9, wMm * 0.13)
          );

          const codeText = pdfText(code.trim());

          stream +=
            `BT /F1 ${codeSize.toFixed(2)} Tf ${(x + w / 2 - codeText.length * codeSize * 0.25).toFixed(2)} ${(y + mm(2.5)).toFixed(2)} Td (${codeText}) Tj ET\n`;

          if (extras) {
            stream +=
              `BT /F1 6 Tf ${(x + w / 2 - extras.length * 1.5).toFixed(2)} ${(y + mm(5)).toFixed(2)} Td (${extras}) Tj ET\n`;
          }

          return stream;
        };

        if (printMode === "A4") {
          const pageW = mm(210);
          const pageH = mm(297);

          const cols = 3;
          const rows = 8;

          const labelW = 63.5;
          const labelH = 33.9;

          const gapX = 2.5;
          const gapY = 2.5;

          let stream = "";

          for (let i = 0; i < copies; i++) {
            const slot = i % (cols * rows);

            const col = slot % cols;
            const row = Math.floor(slot / cols);

            stream += drawLabel(
              7.5 + col * (labelW + gapX),
              4.15 + row * (labelH + gapY),
              labelW,
              labelH,
              pageH
            );

            if (
              slot === cols * rows - 1 ||
              i === copies - 1
            ) {
              pages.push(stream);
              stream = "";
            }
          }
        } else {
          const labelW = 50;
          const labelH = 30;

          for (let i = 0; i < copies; i++) {
            pages.push(
              drawLabel(
                0,
                0,
                labelW,
                labelH,
                mm(labelH)
              )
            );
          }
        }

        const pageW =
          printMode === "A4" ? mm(210) : mm(50);

        const pageH =
          printMode === "A4" ? mm(297) : mm(30);

        const blob = buildVectorPdf(pages, pageW, pageH);

        const url = URL.createObjectURL(blob);

        const link = document.createElement("a");
        link.href = url;
        link.download =
          `zoladi-${code.trim().replace(/[^a-zA-Z0-9-]/g, "")}.pdf`;

        document.body.appendChild(link);
        link.click();
        link.remove();

        window.setTimeout(() => URL.revokeObjectURL(url), 1000);

        setMessage(
          `PDF vetorial criado com ${copies} etiqueta(s). Imprima a 100%, sem ajustar à página.`
        );
      } catch (error) {
        setMessage(
          error instanceof Error
            ? error.message
            : "Falha ao criar o PDF."
        );
      }
    }

    function saveCurrent() {
      if (!validation.valid) {
        setMessage("Corrija o código antes de guardar.");
        return;
      }

      const entry =
        `${description.trim()} | ${code.trim()} | ${format}`;

      const next = [
        entry,
        ...saved.filter(item => item !== entry)
      ].slice(0, 50);

      setSaved(next);

      localStorage.setItem(
        "zoladi-history",
        JSON.stringify(next)
      );

      setMessage("Código guardado no histórico deste navegador.");
    }

    function openWorkspace(target: Page = "generator") {
      setPage(target);
      setMobileMenu(false);
      setMessage("");
    }

    const currentTitle =
      menuItems.find(item => item.id === page)?.label ||
      "Visão geral";

    return (
      <div className="app-shell">
        {page === "home" ? (
          <>
            <header className="site-header">
              <Brand />

              <nav className="top-nav">
                <a href="#recursos">Recursos</a>
                <a href="#qualidade">Qualidade</a>
                <a href="#sobre">Sobre</a>
              </nav>

              <button
                className="button button-primary header-cta"
                onClick={() => openWorkspace()}
              >
                Abrir gerador <ArrowRight size={16} />
              </button>

              <button
                className="icon-button mobile-only"
                aria-label="Abrir menu"
                onClick={() => setMobileMenu(!mobileMenu)}
              >
                <Menu />
              </button>
            </header>

            <main>
              <section className="hero">
                <div className="hero-grid"></div>
                <div className="hero-orb orb-one"></div>
                <div className="hero-orb orb-two"></div>

                <div className="hero-content">
                  <div className="eyebrow">
                    <span className="pulse-dot"></span>
                    {slides[slide].eyebrow}
                  </div>

                  <h1 key={slide}>
                    {slides[slide].title.split("\n").map(
                      (line, index) => (
                        <span key={index}>
                          {line}
                          <br />
                        </span>
                      )
                    )}
                  </h1>

                  <p>{slides[slide].body}</p>

                  <div className="hero-actions">
                    <button
                      className="button button-primary button-large"
                      onClick={() => openWorkspace()}
                    >
                      Experimentar o gerador
                      <ArrowRight size={18} />
                    </button>

                    <a className="text-link" href="#recursos">
                      Explorar funcionalidades
                      <ChevronRight size={17} />
                    </a>
                  </div>

                  <div className="hero-proof">
                    <ShieldCheck size={16} />
                    Geração vetorial
                    <span></span>
                    Fluxo simples
                    <span></span>
                    Foco na leitura
                  </div>
                </div>

                <div className="hero-visual">
                  <div className="visual-glow"></div>

                  <div className="floating-chip chip-top">
                    <Sparkles size={15} />
                    Precisão inteligente
                  </div>

                  <div className="hero-label-card">
                    <div className="label-topline">
                      <span>ETIQUETA DE PRODUTO</span>
                      <span className="label-status">
                        PRÉ-VISUALIZAÇÃO
                      </span>
                    </div>

                    <div className="mock-label">
                      <strong>MORANGO KG</strong>

                      <div className="mock-barcode">
                        <div className="barcode-lines"></div>
                        <span>8907821219319</span>
                      </div>

                      <small>IDENTIFICAÇÃO DO PRODUTO</small>
                    </div>

                    <div className="label-card-footer">
                      <span>
                        <Check size={14} />
                        Descrição no topo
                      </span>
                      <span>EAN-13</span>
                    </div>
                  </div>

                  <div className="floating-chip chip-bottom">
                    <ScanLine size={16} />
                    Pronto para validar
                  </div>

                  <div className="visual-ring ring-a"></div>
                  <div className="visual-ring ring-b"></div>
                </div>

                <div className="slide-controls">
                  <div className="slide-dots">
                    {slides.map((item, index) => (
                      <button
                        key={item.eyebrow}
                        aria-label={`Slide ${index + 1}`}
                        className={slide === index ? "active" : ""}
                        onClick={() => setSlide(index)}
                      />
                    ))}
                  </div>

                  <div className="slide-arrows">
                    <button
                      aria-label="Slide anterior"
                      onClick={() =>
                        setSlide(
                          (slide + slides.length - 1) % slides.length
                        )
                      }
                    >
                      <ChevronLeft size={17} />
                    </button>

                    <button
                      aria-label="Próximo slide"
                      onClick={() =>
                        setSlide((slide + 1) % slides.length)
                      }
                    >
                      <ChevronRight size={17} />
                    </button>
                  </div>
                </div>
              </section>

              <section className="trust-strip">
                <div>
                  <Barcode />
                  <span>
                    <strong>Códigos vetoriais</strong>
                    <small>Base preparada para SVG</small>
                  </span>
                </div>

                <div>
                  <Printer />
                  <span>
                    <strong>Fluxo de impressão</strong>
                    <small>Etiquetas com medidas controladas</small>
                  </span>
                </div>

                <div>
                  <ScanLine />
                  <span>
                    <strong>Validação</strong>
                    <small>Regras e testes de leitura</small>
                  </span>
                </div>

                <div>
                  <Layers3 />
                  <span>
                    <strong>Gestão simples</strong>
                    <small>Produtos num só espaço</small>
                  </span>
                </div>
              </section>

              <section className="section features-section" id="recursos">
                <div className="section-heading">
                  <span className="section-kicker">
                    UM FLUXO, VÁRIAS POSSIBILIDADES
                  </span>

                  <h2>
                    Ferramentas para trabalhar
                    <br />
                    <em>com mais precisão.</em>
                  </h2>

                  <p>
                    Uma plataforma pensada para simplificar a criação,
                    organização e preparação de etiquetas.
                  </p>
                </div>

                <div className="feature-grid">
                  <Feature
                    icon={<WandSparkles />}
                    number="01"
                    title="Geração inteligente"
                    text="Crie códigos de barras e valide os dados antes de preparar a etiqueta."
                  />

                  <Feature
                    icon={<FileSpreadsheet />}
                    number="02"
                    title="Importação em lote"
                    text="Prepare a gestão de listas de produtos através de ficheiros Excel e CSV."
                  />

                  <Feature
                    icon={<Printer />}
                    number="03"
                    title="Impressão flexível"
                    text="Organize etiquetas para folhas A4 e rolos térmicos."
                  />

                  <Feature
                    icon={<Camera />}
                    number="04"
                    title="Teste de leitura"
                    text="Prepare a verificação dos códigos com câmara e leitores físicos."
                  />
                </div>
              </section>

              <section className="quality-section" id="qualidade">
                <div className="quality-copy">
                  <span className="section-kicker">
                    QUALIDADE DESDE A ORIGEM
                  </span>

                  <h2>
                    Um código correto
                    <br />
                    é mais do que <em>barras bonitas.</em>
                  </h2>

                  <p>
                    A legibilidade depende da simbologia, dos dados,
                    das dimensões, das margens de segurança e da
                    qualidade de impressão. O ZOLADI será desenvolvido
                    com esses critérios desde o início.
                  </p>

                  <div className="quality-points">
                    <span><Check /> Dígito verificador</span>
                    <span><Check /> Zona de silêncio</span>
                    <span><Check /> Contraste elevado</span>
                    <span><Check /> Escala de impressão</span>
                  </div>
                </div>

                <div className="quality-art">
                  <div className="scan-beam"></div>

                  <div className="quality-barcode">
                    <div className="barcode-lines"></div>
                    <b>8907821219319</b>
                  </div>

                  <div className="quality-badge">
                    <ShieldCheck />
                    Qualidade em primeiro lugar
                  </div>
                </div>
              </section>

              <section className="final-cta" id="sobre">
                <div className="cta-spark">
                  <Sparkles />
                </div>

                <span className="section-kicker">
                  ZOLADI BARCODE GENERATOR
                </span>

                <h2>
                  Vamos identificar melhor.
                  <br />
                  <em>Vamos trabalhar melhor.</em>
                </h2>

                <p>
                  Comece a preparar as suas etiquetas com uma
                  experiência criada para produtividade e precisão.
                </p>

                <button
                  className="button button-primary button-large"
                  onClick={() => openWorkspace()}
                >
                  Entrar no gerador
                  <ArrowRight size={18} />
                </button>
              </section>
            </main>

            <footer className="site-footer">
              <Brand compact />
              <span>
                © {new Date().getFullYear()} ZOLADI Barcode Generator.
                Desenvolvido por JMima Software Tech · © 2026 Todos os direitos reservados · Feito em Luanda, Angola
              </span>
              <span>Precisão em cada linha.</span>
            </footer>
          </>
        ) : (
          <div className="workspace">
            <aside
              className={`sidebar ${mobileMenu ? "sidebar-open" : ""}`}
            >
              <div className="sidebar-brand-row">
                <Brand compact />

                <button
                  className="icon-button sidebar-close"
                  onClick={() => setMobileMenu(false)}
                >
                  <X />
                </button>
              </div>

              <button
                className="back-home"
                onClick={() => setPage("home")}
              >
                <ChevronLeft size={16} />
                Página inicial
              </button>

              <div className="sidebar-menu">
                <span className="menu-caption">
                  MENU PRINCIPAL
                </span>

                {menuItems.map(item => {
                  const Icon = item.icon;

                  return (
                    <button
                      key={item.id}
                      className={`menu-item ${page === item.id ? "selected" : ""}`}
                      onClick={() => openWorkspace(item.id)}
                    >
                      <Icon size={18} />
                      <span>{item.label}</span>
                      {item.id === "generator" && (
                        <span className="menu-indicator" />
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="sidebar-bottom">
                <div className="sidebar-help">
                  <CircleHelp size={18} />
                  <span>
                    <b>Precisa de ajuda?</b>
                    <small>
                      Consulte as orientações do sistema.
                    </small>
                  </span>
                </div>

                <div className="sidebar-version">
                  ZOLADI
                  <span>VERSÃO 0.3.0</span>
                </div>
              </div>
            </aside>

            <div className="workspace-main">
              <header className="workspace-topbar">
                <button
                  className="icon-button mobile-only"
                  onClick={() => setMobileMenu(true)}
                >
                  <Menu />
                </button>

                <div className="breadcrumb">
                  ZOLADI
                  <ChevronRight size={14} />
                  <strong>{currentTitle}</strong>
                </div>

                <div className="topbar-right">
                  <span className="local-indicator">
                    <i />
                    Modo local
                  </span>

                  <div className="avatar">Z</div>
                </div>
              </header>

              <main className="workspace-content">
                <div className="workspace-heading">
                  <div>
                    <span className="section-kicker">
                      ÁREA DE TRABALHO
                    </span>

                    <h1>{currentTitle}</h1>

                    <p>
                      Crie e prepare identificações de produto
                      com controlo sobre os dados e a apresentação.
                    </p>
                  </div>

                  <div className="heading-date">
                    <Clock3 size={15} />
                    Ambiente local
                  </div>
                </div>

                {page === "generator" ? (
                  <div className="generator-layout">
                    <section className="panel editor-panel">
                      <div className="panel-heading">
                        <div>
                          <span className="panel-icon">
                            <Tag size={18} />
                          </span>

                          <div>
                            <h2>Dados da etiqueta</h2>
                            <p>
                              Preencha os campos para atualizar a pré-visualização.
                            </p>
                          </div>
                        </div>

                        <span className="step-label">
                          PASSO 01
                        </span>
                      </div>

                      <div className="form-field">
                        <label htmlFor="description">
                          Descrição do produto
                          <span>OBRIGATÓRIO</span>
                        </label>

                        <input
                          id="description"
                          value={description}
                          onChange={e => setDescription(e.target.value)}
                          placeholder="Ex.: MORANGO KG"
                          maxLength={40}
                        />

                        <small>
                          A descrição será apresentada na parte superior da etiqueta.
                        </small>
                      </div>

                      <div className="form-field">
                        <label htmlFor="format">
                          Tipo de código
                        </label>

                        <select
                          id="format"
                          value={format}
                          onChange={e =>
                            setFormat(e.target.value as Format)
                          }
                        >
                          <option value="EAN13">EAN-13</option>
                          <option value="EAN8">EAN-8</option>
                          <option value="CODE128">Code 128</option>
                          <option value="CODE128-4">Code 128 — 4 dígitos</option>
                        </select>
                      </div>

                      <div className="form-field">
                        <label htmlFor="code">
                          Código do produto
                        </label>

                        <div className="input-action">
                          <input
                            id="code"
                            value={code}
                            onChange={e =>
                              setCode(
                                format === "CODE128-4"
                                  ? e.target.value.replace(/\D/g, "").slice(0, 4)
                                  : e.target.value
                              )
                            }
                            maxLength={format === "CODE128-4" ? 4 : undefined}
                            inputMode={format === "CODE128-4" ? "numeric" : "text"}
                            placeholder={
                              format === "CODE128-4"
                                ? "Ex.: 0001"
                                : "Introduza o código"
                            }
                          />

                          <button
                            className="button button-secondary"
                            onClick={generateInternalCode}
                          >
                            <WandSparkles size={15} />
                            Gerar automático
                          </button>
                        </div>

                        <div
                          className={`validation-note ${validation.valid ? "valid" : "invalid"}`}
                        >
                          <span>
                            {validation.valid
                              ? <Check size={14} />
                              : <CircleHelp size={14} />}
                          </span>

                          {validation.text}
                        </div>
                      </div>

                      <div className="form-row">
                        <div className="form-field">
                          <label htmlFor="quantity">
                            Quantidade
                          </label>

                          <input
                            id="quantity"
                            type="number"
                            min="1"
                            max="10000"
                            value={quantity}
                            onChange={e =>
                              setQuantity(
                                Math.max(
                                  1,
                                  Math.min(
                                    10000,
                                    Number(e.target.value) || 1
                                  )
                                )
                              )
                            }
                          />
                        </div>

                        <div className="form-field">
                          <label htmlFor="printMode">
                            Formato de impressão
                          </label>

                          <select
                            id="printMode"
                            value={printMode}
                            onChange={e =>
                              setPrintMode(e.target.value as PrintMode)
                            }
                          >
                            <option value="A4">
                              A4 · 3 × 8 etiquetas
                            </option>
                            <option value="THERMAL">
                              Rolo · 50 × 30 mm
                            </option>
                          </select>
                        </div>
                      </div>

                      <div className="optional-block">
                        <div className="optional-row">
                          <div>
                            <b>Linhas de corte</b>
                            <small>
                              Contorno fino em cada etiqueta.
                            </small>
                          </div>

                          <button
                            className={`toggle ${cutLines ? "on" : ""}`}
                            onClick={() => setCutLines(!cutLines)}
                            aria-label="Ativar linhas de corte"
                          >
                            <span />
                          </button>
                        </div>
                      </div>

                      <div className="optional-block">
                        <div className="optional-row">
                          <div>
                            <b>Mostrar preço</b>
                            <small>
                              Adicionar preço em Kz à etiqueta.
                            </small>
                          </div>

                          <button
                            className={`toggle ${priceEnabled ? "on" : ""}`}
                            onClick={() => setPriceEnabled(!priceEnabled)}
                            aria-label="Ativar preço"
                          >
                            <span />
                          </button>
                        </div>

                        {priceEnabled && (
                          <input
                            className="optional-input"
                            value={price}
                            onChange={e => setPrice(e.target.value)}
                            placeholder="Preço em Kz"
                          />
                        )}
                      </div>

                      <div className="optional-block">
                        <div className="optional-row">
                          <div>
                            <b>Mostrar lote / validade</b>
                            <small>
                              Informação adicional na etiqueta.
                            </small>
                          </div>

                          <button
                            className={`toggle ${batchEnabled ? "on" : ""}`}
                            onClick={() => setBatchEnabled(!batchEnabled)}
                            aria-label="Ativar lote"
                          >
                            <span />
                          </button>
                        </div>

                        {batchEnabled && (
                          <input
                            className="optional-input"
                            value={batch}
                            onChange={e => setBatch(e.target.value)}
                            placeholder="Lote ou validade"
                          />
                        )}
                      </div>

                      <div className="editor-actions">
                        <button
                          className="button button-primary"
                          onClick={saveCurrent}
                        >
                          <Star size={16} />
                          Guardar no histórico
                        </button>

                        <button
                          className="button button-secondary"
                          onClick={() => openWorkspace("print")}
                        >
                          <Printer size={16} />
                          Preparar impressão
                        </button>

                        <button
                          className="button button-ghost"
                          onClick={() => {
                            setCode("");
                            setMessage("");
                          }}
                        >
                          <X size={16} />
                          Limpar código
                        </button>
                      </div>

                      {message && (
                        <div className="feedback-message">
                          {message}
                        </div>
                      )}
                    </section>

                    <section className="panel preview-panel">
                      <div className="panel-heading">
                        <div>
                          <span className="panel-icon cyan">
                            <ScanLine size={18} />
                          </span>

                          <div>
                            <h2>Pré-visualização</h2>
                            <p>
                              Representação do modelo de etiqueta.
                            </p>
                          </div>
                        </div>

                        <span className="live-label">
                          <i />
                          AO VIVO
                        </span>
                      </div>

                      <div className="preview-stage">
                        <div className="product-label">
                          <strong className="label-description">
                            {description || "DESCRIÇÃO DO PRODUTO"}
                          </strong>

                          <div className="barcode-holder">
                            <svg
                              ref={barcodeRef}
                              aria-label="Pré-visualização do código de barras"
                            />

                            {!validation.valid && (
                              <div className="barcode-placeholder">
                                <Barcode size={42} />
                                <span>
                                  O código será apresentado
                                  <br />
                                  após validação.
                                </span>
                              </div>
                            )}
                          </div>

                          <div className="label-extra">
                            {priceEnabled && price && (
                              <span>{price} Kz</span>
                            )}

                            {batchEnabled && batch && (
                              <span>{batch}</span>
                            )}
                          </div>
                        </div>

                        <span className="preview-caption">
                          ETIQUETA · {format} · {quantity} UN.
                        </span>
                      </div>

                      <div className="preview-status">
                        <div
                          className={`status-icon ${validation.valid ? "ok" : "warning"}`}
                        >
                          {validation.valid
                            ? <ShieldCheck size={18} />
                            : <CircleHelp size={18} />}
                        </div>

                        <div>
                          <b>
                            {validation.valid
                              ? "Validação dos dados"
                              : "Verifique os dados"}
                          </b>

                          <small>{validation.text}</small>
                        </div>
                      </div>

                      <div className="preview-note">
                        <ShieldCheck size={16} />
                        <span>
                          Pré-visualização vetorial. A leitura final
                          deve ser confirmada com impressão e scanner físico.
                        </span>
                      </div>
                    </section>
                  </div>
                ) : page === "print" ? (
                  <section className="panel simple-panel print-settings-panel">
                    <div className="panel-heading">
                      <div>
                        <span className="panel-icon">
                          <Printer size={18} />
                        </span>

                        <div>
                          <h2>Configurar folha de impressão</h2>
                          <p>
                            Escolha o suporte físico antes de gerar o documento.
                          </p>
                        </div>
                      </div>

                      <span className="step-label">
                        IMPRESSÃO VETORIAL
                      </span>
                    </div>

                    <div className="print-choice-grid">
                      <button
                        className={`print-choice ${printMode === "A4" ? "selected" : ""}`}
                        onClick={() => setPrintMode("A4")}
                      >
                        <Grid2X2 size={22} />
                        <b>Folha A4 em grelha</b>
                        <span>
                          3 colunas × 8 linhas · 63,5 × 33,9 mm
                        </span>
                      </button>

                      <button
                        className={`print-choice ${printMode === "THERMAL" ? "selected" : ""}`}
                        onClick={() => setPrintMode("THERMAL")}
                      >
                        <Printer size={22} />
                        <b>Rolo térmico</b>
                        <span>
                          Etiqueta individual · 50 × 30 mm
                        </span>
                      </button>
                    </div>

                    <div className="print-summary">
                      <div>
                        <b>Produto</b>
                        <span>{description || "Sem descrição"}</span>
                      </div>

                      <div>
                        <b>Código</b>
                        <span>{code || "—"} · {format}</span>
                      </div>

                      <div>
                        <b>Quantidade</b>
                        <span>{quantity} etiqueta(s)</span>
                      </div>
                    </div>

                    <div className="optional-block">
                      <div className="optional-row">
                        <div>
                          <b>Linhas de corte</b>
                          <small>
                            Adicionar contorno para orientar o corte.
                          </small>
                        </div>

                        <button
                          className={`toggle ${cutLines ? "on" : ""}`}
                          onClick={() => setCutLines(!cutLines)}
                          aria-label="Ativar linhas de corte"
                        >
                          <span />
                        </button>
                      </div>
                    </div>

                    <div className="print-warning">
                      <ShieldCheck size={17} />
                      <span>
                        O código é desenhado em formato vetorial.
                        Na impressão, selecione escala 100% / tamanho real
                        e desative “Ajustar à página”. A leitura deve ser
                        confirmada com o scanner e a impressora utilizados.
                      </span>
                    </div>

                    <div className="editor-actions">
                      <button
                        className="button button-primary"
                        onClick={exportVectorPdf}
                      >
                        <Download size={16} />
                        Exportar PDF vetorial
                      </button>

                      <button
                        className="button button-ghost"
                        onClick={() => openWorkspace("generator")}
                      >
                        Voltar ao gerador
                      </button>
                    </div>

                    {message && (
                      <div className="feedback-message">
                        {message}
                      </div>
                    )}
                  </section>
                ) : page === "history" ? (
                  <section className="panel simple-panel">
                    <div className="panel-heading">
                      <div>
                        <span className="panel-icon">
                          <History size={18} />
                        </span>

                        <div>
                          <h2>Códigos recentes</h2>
                          <p>
                            Registos guardados neste navegador.
                          </p>
                        </div>
                      </div>
                    </div>

                    {saved.length ? (
                      saved.map((item, index) => (
                        <div className="history-item" key={index}>
                          <Barcode />
                          <span>{item}</span>

                          <button
                            className="button button-secondary"
                            onClick={() => {
                              const parts = item.split(" | ");

                              setDescription(parts[0]);
                              setCode(parts[1]);
                              setFormat(parts[2] as Format);

                              openWorkspace("generator");
                            }}
                          >
                            Abrir
                          </button>
                        </div>
                      ))
                    ) : (
                      <div className="empty-state">
                        <History size={34} />
                        <b>
                          Ainda não existem códigos guardados.
                        </b>
                        <span>
                          Use o gerador para criar e guardar o primeiro registo.
                        </span>

                        <button
                          className="button button-primary"
                          onClick={() => openWorkspace("generator")}
                        >
                          Abrir gerador
                        </button>
                      </div>
                    )}
                  </section>
                  ) : page === "import" || page === "library" ? (
                    <BatchManager view={page} onNavigate={setPage} />
) : (
  <section className="panel coming-panel">
    <div className="coming-icon">
      {page === "scanner" ? (
        <Camera />
      ) : (
        <Settings2 />
      )}
    </div>

    <span className="section-kicker">
      MÓDULO PLANEADO
    </span>

    <h2>{currentTitle}</h2>

    <p>
      Este módulo faz parte do plano de desenvolvimento
      do ZOLADI. Vamos implementá-lo por etapas,
      mantendo a qualidade e a consistência do sistema.
    </p>

    <button
      className="button button-primary"
      onClick={() => openWorkspace("generator")}
    >
      Voltar ao gerador
      <ArrowRight size={16} />
    </button>
  </section>
)}

                <footer className="workspace-footer">
                  <span>
                    © {new Date().getFullYear()} ZOLADI Barcode Generator
                  </span>
                  <span>
                    Construído para precisão e produtividade.
                  </span>
                </footer>
              </main>
            </div>
          </div>
        )}
      </div>
    );
  }

  function Feature({
    icon,
    number,
    title,
    text
  }: {
    icon: ReactNode;
    number: string;
    title: string;
    text: string;
  }) {
    return (
      <article className="feature-card">
        <div className="feature-top">
          <span className="feature-icon">{icon}</span>
          <span>{number}</span>
        </div>

        <h3>{title}</h3>
        <p>{text}</p>
        <div className="feature-line"></div>
      </article>
    );
  }

  export default App;
