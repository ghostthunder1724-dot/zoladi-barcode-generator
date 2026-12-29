import { useEffect, useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import JsBarcode from "jsbarcode";
import {
  FileSpreadsheet,
  Search,
  Package,
  Printer,
  Trash2,
  Plus,
  Upload,
  Check,
  AlertTriangle,
  Barcode,
  X,
  RefreshCw,
  ChevronLeft,
  ChevronRight
} from "lucide-react";

type Format = "EAN13" | "EAN8" | "CODE128" | "CODE128-4";

type Product = {
  id: string;
  description: string;
  code: string;
  format: Format;
  quantity: number;
  price: string;
  batch: string;
  valid: boolean;
  error: string;
};

type QueueItem = Product & {
  quantity: number;
};

const PRODUCTS_KEY = "zoladi-products";
const QUEUE_KEY = "zoladi-print-queue";

const DB_NAME = "zoladi-barcode-database";
const DB_VERSION = 1;
const PRODUCTS_STORE = "products";
const QUEUE_STORE = "queue";

const IMPORT_LIMIT = 150000;
const PAGE_SIZE = 100;

let databasePromise: Promise<IDBDatabase> | null = null;

function readLegacyStorage<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) as T : fallback;
  } catch {
    return fallback;
  }
}

function getDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise;

  databasePromise = new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) {
      reject(new Error("Este navegador não suporta IndexedDB."));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(PRODUCTS_STORE)) {
        db.createObjectStore(PRODUCTS_STORE, { keyPath: "id" });
      }

      if (!db.objectStoreNames.contains(QUEUE_STORE)) {
        db.createObjectStore(QUEUE_STORE, { keyPath: "id" });
      }
    };

    request.onsuccess = async () => {
      const db = request.result;

      try {
        await migrateLegacyStore(db, PRODUCTS_STORE, PRODUCTS_KEY);
        await migrateLegacyStore(db, QUEUE_STORE, QUEUE_KEY);
        resolve(db);
      } catch (error) {
        databasePromise = null;
        reject(error);
      }
    };

    request.onerror = () => {
      databasePromise = null;
      reject(request.error || new Error("Erro ao abrir a base de dados."));
    };

    request.onblocked = () => {
      databasePromise = null;
      reject(new Error("A base de dados está bloqueada por outra janela."));
    };
  });

  return databasePromise;
}

async function migrateLegacyStore(
  db: IDBDatabase,
  storeName: string,
  legacyKey: string
) {
  const flag = `zoladi-indexeddb-migrated-${storeName}`;

  if (localStorage.getItem(flag) === "1") return;

  const existing = await getAllFromStore<Product | QueueItem>(
    db,
    storeName
  );

  if (existing.length === 0) {
    const legacy = readLegacyStorage<(Product | QueueItem)[]>(
      legacyKey,
      []
    );

    if (Array.isArray(legacy) && legacy.length > 0) {
      await putManyInStore(db, storeName, legacy);
    }
  }

  localStorage.setItem(flag, "1");
}

function getAllFromStore<T>(
  db: IDBDatabase,
  storeName: string
): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, "readonly");
    const request = transaction.objectStore(storeName).getAll();

    request.onsuccess = () => resolve(request.result as T[]);
    request.onerror = () => reject(request.error);
  });
}

function putManyInStore<T extends { id: string }>(
  db: IDBDatabase,
  storeName: string,
  items: T[]
): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, "readwrite");
    const store = transaction.objectStore(storeName);

    items.forEach(item => store.put(item));

    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

function putOneInStore<T extends { id: string }>(
  db: IDBDatabase,
  storeName: string,
  item: T
): Promise<void> {
  return putManyInStore(db, storeName, [item]);
}

function deleteFromStore(
  db: IDBDatabase,
  storeName: string,
  id: string
): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, "readwrite");

    transaction.objectStore(storeName).delete(id);

    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

function clearStore(
  db: IDBDatabase,
  storeName: string
): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, "readwrite");

    transaction.objectStore(storeName).clear();

    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

function normalizeHeader(value: unknown) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function getFormat(value: string, code: string): Format {
  const normalized = normalizeHeader(value);

  if (normalized.includes("ean13")) return "EAN13";
  if (normalized.includes("ean8")) return "EAN8";
  if (normalized.includes("code1284")) return "CODE128-4";
  if (normalized.includes("code128")) return "CODE128";

  if (/^\d{13}$/.test(code)) return "EAN13";
  if (/^\d{8}$/.test(code)) return "EAN8";
  if (/^\d{4}$/.test(code)) return "CODE128-4";

  return "CODE128";
}

function isValidEan13(value: string) {
  if (!/^\d{13}$/.test(value)) return false;

  const sum = [...value.slice(0, 12)].reduce(
    (total, digit, index) =>
      total + Number(digit) * (index % 2 === 0 ? 1 : 3),
    0
  );

  return String((10 - sum % 10) % 10) === value[12];
}

function isValidEan8(value: string) {
  if (!/^\d{8}$/.test(value)) return false;

  const sum = [...value.slice(0, 7)].reduce(
    (total, digit, index) =>
      total + Number(digit) * (index % 2 === 0 ? 3 : 1),
    0
  );

  return String((10 - sum % 10) % 10) === value[7];
}

function validateCode(code: string, format: Format) {
  if (!code) return "Código vazio.";

  if (format === "EAN13") {
    return isValidEan13(code)
      ? ""
      : "EAN-13 inválido: verifique os 13 algarismos e o dígito verificador.";
  }

  if (format === "EAN8") {
    return isValidEan8(code)
      ? ""
      : "EAN-8 inválido: verifique os 8 algarismos e o dígito verificador.";
  }

  if (format === "CODE128-4") {
    return /^\d{4}$/.test(code)
      ? ""
      : "Code 128 de 4 dígitos exige exactamente 4 algarismos.";
  }

  return /^[\x20-\x7E]+$/.test(code)
    ? ""
    : "Code 128 aceita apenas caracteres ASCII imprimíveis.";
}

function getCell(row: Record<string, unknown>, names: string[]) {
  const wanted = names.map(normalizeHeader);

  const key = Object.keys(row).find(
    item => wanted.includes(normalizeHeader(item))
  );

  return key ? String(row[key] ?? "").trim() : "";
}

async function readWorkbook(file: File) {
  const buffer = await file.arrayBuffer();

  if (file.name.toLowerCase().endsWith(".csv")) {
    let text: string;

    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    } catch {
      // CSV gravado pelo Excel em Windows
      text = new TextDecoder("windows-1252").decode(buffer);
    }

    // raw: mantém zeros à esquerda e códigos longos como texto
    return XLSX.read(text, { type: "string", raw: true });
  }

  return XLSX.read(buffer, { type: "array", cellNF: true });
}

// Evita que um EAN-13 numérico seja lido como "5,60123E+12"
function keepFullNumbers(sheet: XLSX.WorkSheet) {
  Object.keys(sheet).forEach(address => {
    if (address.startsWith("!")) return;

    const cell = sheet[address] as XLSX.CellObject;

    if (
      cell.t === "n" &&
      Number.isInteger(cell.v) &&
      (!cell.z || cell.z === "General")
    ) {
      cell.w = String(cell.v);
    }
  });
}

function createId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function normalizeQuantity(value: string | number) {
  const number = Number(value);

  if (!Number.isFinite(number) || number < 1) {
    return 1;
  }

  return Math.min(10000, Math.floor(number));
}

function getDuplicateKey(product: Pick<Product, "code" | "format">) {
  return `${product.format}:${product.code.trim().toUpperCase()}`;
}

function Pagination({
  page,
  total,
  onChange
}: {
  page: number;
  total: number;
  onChange: (page: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  if (total <= PAGE_SIZE) return null;

  return (
    <div className="batch-pagination">
      <span>
        Página {page + 1} de {totalPages}
        {" · "}
        {total.toLocaleString("pt-PT")} registos
      </span>

      <div>
        <button
          type="button"
          disabled={page === 0}
          onClick={() => onChange(Math.max(0, page - 1))}
          aria-label="Página anterior"
        >
          <ChevronLeft size={17} />
        </button>

        <button
          type="button"
          disabled={page >= totalPages - 1}
          onClick={() => onChange(Math.min(totalPages - 1, page + 1))}
          aria-label="Página seguinte"
        >
          <ChevronRight size={17} />
        </button>
      </div>
    </div>
  );
}

type BatchManagerProps = {
  view: "import" | "library";
  onNavigate: (view: "import" | "library") => void;
};

export default function BatchManager({
  view,
  onNavigate
}: BatchManagerProps) {
  const [products, setProducts] = useState<Product[]>([]);
  const [queue, setQueue] = useState<QueueItem[]>([]);

  const [loading, setLoading] = useState(true);

  const [importRows, setImportRows] = useState<Product[]>([]);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [message, setMessage] = useState("");

  const [activeTab, setActiveTab] = useState<"library" | "queue">("library");
  const [printMode, setPrintMode] = useState<"A4" | "THERMAL">("A4");
  const [cutLines, setCutLines] = useState(true);

  const [importPage, setImportPage] = useState(0);
  const [libraryPage, setLibraryPage] = useState(0);
  const [queuePage, setQueuePage] = useState(0);

  const [productQuantityDrafts, setProductQuantityDrafts] =
    useState<Record<string, string>>({});

  const [queueQuantityDrafts, setQueueQuantityDrafts] =
    useState<Record<string, string>>({});

  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;

    async function loadDatabase() {
      try {
        const db = await getDatabase();

        const [savedProducts, savedQueue] = await Promise.all([
          getAllFromStore<Product>(db, PRODUCTS_STORE),
          getAllFromStore<QueueItem>(db, QUEUE_STORE)
        ]);

        if (!active) return;

        setProducts(savedProducts);
        setQueue(savedQueue);
      } catch (error) {
        console.error("Erro ao carregar IndexedDB:", error);

        if (active) {
          setMessage(
            "Não foi possível abrir a biblioteca local. Verifique o armazenamento do navegador."
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadDatabase();

    return () => {
      active = false;
    };
  }, []);

  const filteredProducts = useMemo(() => {
    const term = search.trim().toLowerCase();

    if (!term) return products;

    return products.filter(product =>
      product.description.toLowerCase().includes(term) ||
      product.code.toLowerCase().includes(term)
    );
  }, [products, search]);

  const visibleImportRows = useMemo(
    () => importRows.slice(
      importPage * PAGE_SIZE,
      (importPage + 1) * PAGE_SIZE
    ),
    [importRows, importPage]
  );

  const visibleProducts = useMemo(
    () => filteredProducts.slice(
      libraryPage * PAGE_SIZE,
      (libraryPage + 1) * PAGE_SIZE
    ),
    [filteredProducts, libraryPage]
  );

  const visibleQueue = useMemo(
    () => queue.slice(
      queuePage * PAGE_SIZE,
      (queuePage + 1) * PAGE_SIZE
    ),
    [queue, queuePage]
  );

  const validImportCount = useMemo(
    () => importRows.filter(item => item.valid).length,
    [importRows]
  );

  const invalidImportCount = importRows.length - validImportCount;

  const queueWithDrafts = queue.map(item => ({
    ...item,
    quantity: normalizeQuantity(
      queueQuantityDrafts[item.id] ?? item.quantity
    )
  }));

  const totalLabels = queueWithDrafts.reduce(
    (total, item) => total + item.quantity,
    0
  );

  useEffect(() => {
    const lastPage = (total: number) =>
      Math.max(0, Math.ceil(total / PAGE_SIZE) - 1);

    setLibraryPage(page => Math.min(page, lastPage(filteredProducts.length)));
    setQueuePage(page => Math.min(page, lastPage(queue.length)));
  }, [filteredProducts.length, queue.length]);

  async function importFile(file: File) {
    setMessage("");
    setImportRows([]);
    setImportPage(0);

    try {
      const workbook = await readWorkbook(file);

      const firstSheet = workbook.Sheets[workbook.SheetNames[0]];

      if (!firstSheet) {
        setMessage("O ficheiro não contém uma folha de dados.");
        return;
      }

      keepFullNumbers(firstSheet);

      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
        firstSheet,
        {
          defval: "",
          raw: false
        }
      );

      if (!rows.length) {
        setMessage("Não foram encontrados produtos no ficheiro.");
        return;
      }

      if (rows.length > IMPORT_LIMIT) {
        setMessage(
          `O ficheiro contém ${rows.length.toLocaleString("pt-PT")} registos. O limite é de ${IMPORT_LIMIT.toLocaleString("pt-PT")} produtos por ficheiro.`
        );
        return;
      }

      const seen = new Set<string>();

      const existingKeys = new Set(
        products.map(item => getDuplicateKey(item))
      );

      const parsed: Product[] = rows.map(row => {
        const description = getCell(row, [
          "Descrição",
          "Descricao",
          "Produto",
          "Description",
          "Product",
          "Nome"
        ]);

        const code = getCell(row, [
          "Código",
          "Codigo",
          "Código de barras",
          "Codigo de barras",
          "Barcode",
          "Code",
          "EAN"
        ]).replace(/\s/g, "");

        const formatText = getCell(row, [
          "Formato",
          "Format",
          "Tipo",
          "Tipo de código"
        ]);

        const quantityText = getCell(row, [
          "Quantidade",
          "Qtd",
          "Quantity",
          "Etiquetas"
        ]);

        const price = getCell(row, [
          "Preço",
          "Preco",
          "Price"
        ]);

        const batch = getCell(row, [
          "Lote",
          "Validade",
          "Batch",
          "Expiry"
        ]);

        const format = getFormat(formatText, code);
        const quantityNumber = Number(quantityText || 1);

        const quantity = Number.isFinite(quantityNumber)
          ? normalizeQuantity(quantityNumber)
          : 1;

        let error = "";

        if (!description) {
          error = "Descrição do produto em falta.";
        } else {
          error = validateCode(code, format);
        }

        const product: Product = {
          id: createId(),
          description,
          code,
          format,
          quantity,
          price,
          batch,
          valid: false,
          error
        };

        const duplicateKey = getDuplicateKey(product);

        if (!error && seen.has(duplicateKey)) {
          error = "Produto duplicado neste ficheiro.";
        }

        if (!error && existingKeys.has(duplicateKey)) {
          error = "Produto duplicado na biblioteca.";
        }

        if (code) seen.add(duplicateKey);

        product.error = error;
        product.valid = !error;

        return product;
      });

      setImportRows(parsed);

      setMessage(
        `Ficheiro analisado: ${parsed.length.toLocaleString("pt-PT")} produto(s) encontrado(s).`
      );
    } catch (error) {
      console.error("Erro ao importar ficheiro:", error);

      setMessage(
        "Não foi possível ler o ficheiro. Confirme se é Excel ou CSV válido."
      );
    }
  }

  async function confirmImport() {
    const accepted = importRows.filter(item => item.valid);

    if (!accepted.length) {
      setMessage("Não existem produtos válidos para importar.");
      return;
    }

    try {
      const db = await getDatabase();

      await putManyInStore(db, PRODUCTS_STORE, accepted);

      setProducts(current => [...current, ...accepted]);
      setImportRows([]);
      setSelected([]);
      setLibraryPage(0);

      setMessage(
        `${accepted.length.toLocaleString("pt-PT")} produto(s) importado(s) para a biblioteca.`
      );

      setActiveTab("library");
      onNavigate("library");
    } catch (error) {
      console.error("Erro ao guardar produtos:", error);

      setMessage(
        "Não foi possível guardar os produtos. Verifique o espaço disponível no navegador."
      );
    }
  }

  function toggleSelected(id: string) {
    setSelected(current =>
      current.includes(id)
        ? current.filter(item => item !== id)
        : [...current, id]
    );
  }

  function selectAllVisible() {
    const visibleIds = filteredProducts
      .slice(libraryPage * PAGE_SIZE, (libraryPage + 1) * PAGE_SIZE)
      .filter(item => item.valid)
      .map(item => item.id);

    setSelected(current => {
      const allSelected =
        visibleIds.length > 0 &&
        visibleIds.every(id => current.includes(id));

      return allSelected
        ? current.filter(id => !visibleIds.includes(id))
        : [...new Set([...current, ...visibleIds])];
    });
  }

  async function addSelectedToQueue() {
    const chosen = products.filter(
      item => selected.includes(item.id) && item.valid
    );

    if (!chosen.length) {
      setMessage("Seleccione pelo menos um produto válido.");
      return;
    }

    const next = [...queue];

    chosen.forEach(product => {
      const entry: QueueItem = {
        ...product,
        quantity: normalizeQuantity(
          productQuantityDrafts[product.id] ?? product.quantity
        )
      };

      const index = next.findIndex(item => item.id === product.id);

      if (index >= 0) {
        next[index] = entry;
      } else {
        next.push(entry);
      }
    });

    try {
      const db = await getDatabase();

      await putManyInStore(db, QUEUE_STORE, next);

      setQueue(next);
      setSelected([]);
      setQueuePage(0);

      setMessage(`${chosen.length} produto(s) adicionado(s) à fila.`);
      setActiveTab("queue");
    } catch (error) {
      console.error("Erro ao actualizar fila:", error);
      setMessage("Não foi possível guardar a fila de impressão.");
    }
  }

  function updateProductQuantity(id: string, value: string) {
    setProductQuantityDrafts(current => ({
      ...current,
      [id]: value
    }));
  }

  async function commitProductQuantity(id: string) {
    const draft = productQuantityDrafts[id];

    if (draft === undefined) return;

    const product = products.find(item => item.id === id);
    if (!product) return;

    const updated = {
      ...product,
      quantity: normalizeQuantity(draft)
    };

    try {
      const db = await getDatabase();

      await putOneInStore(db, PRODUCTS_STORE, updated);

      setProducts(current =>
        current.map(item => item.id === id ? updated : item)
      );
    } catch (error) {
      console.error("Erro ao actualizar quantidade:", error);
      setMessage("Não foi possível guardar a nova quantidade.");
    }

    setProductQuantityDrafts(current => {
      const next = { ...current };
      delete next[id];
      return next;
    });
  }

  function updateQueueQuantity(id: string, value: string) {
    setQueueQuantityDrafts(current => ({
      ...current,
      [id]: value
    }));
  }

  async function commitQueueQuantity(id: string) {
    const draft = queueQuantityDrafts[id];

    if (draft === undefined) return;

    const item = queue.find(entry => entry.id === id);
    if (!item) return;

    const updated = {
      ...item,
      quantity: normalizeQuantity(draft)
    };

    try {
      const db = await getDatabase();

      await putOneInStore(db, QUEUE_STORE, updated);

      setQueue(current =>
        current.map(entry => entry.id === id ? updated : entry)
      );
    } catch (error) {
      console.error("Erro ao actualizar fila:", error);
      setMessage("Não foi possível guardar a quantidade da fila.");
    }

    setQueueQuantityDrafts(current => {
      const next = { ...current };
      delete next[id];
      return next;
    });
  }

  async function removeProduct(id: string) {
    try {
      const db = await getDatabase();

      await Promise.all([
        deleteFromStore(db, PRODUCTS_STORE, id),
        deleteFromStore(db, QUEUE_STORE, id)
      ]);

      setProducts(current => current.filter(item => item.id !== id));
      setQueue(current => current.filter(item => item.id !== id));
      setSelected(current => current.filter(item => item !== id));

      setProductQuantityDrafts(current => {
        const next = { ...current };
        delete next[id];
        return next;
      });

      setQueueQuantityDrafts(current => {
        const next = { ...current };
        delete next[id];
        return next;
      });

      setMessage("Produto removido.");
    } catch (error) {
      console.error("Erro ao remover produto:", error);
      setMessage("Não foi possível remover o produto.");
    }
  }

  async function removeQueueItem(id: string) {
    try {
      const db = await getDatabase();

      await deleteFromStore(db, QUEUE_STORE, id);

      setQueue(current => current.filter(item => item.id !== id));

      setQueueQuantityDrafts(current => {
        const next = { ...current };
        delete next[id];
        return next;
      });
    } catch (error) {
      console.error("Erro ao remover item da fila:", error);
      setMessage("Não foi possível remover o artigo da fila.");
    }
  }

  async function clearQueue() {
    try {
      const db = await getDatabase();

      await clearStore(db, QUEUE_STORE);

      setQueue([]);
      setQueueQuantityDrafts({});
      setQueuePage(0);
      setMessage("Fila de impressão limpa.");
    } catch (error) {
      console.error("Erro ao limpar fila:", error);
      setMessage("Não foi possível limpar a fila.");
    }
  }

  function printQueue() {
    if (!queue.length) {
      setMessage("A fila de impressão está vazia.");
      return;
    }

    try {
      const labels: string[] = [];

      queueWithDrafts.forEach(product => {
        const svg = document.createElementNS(
          "http://www.w3.org/2000/svg",
          "svg"
        );

        JsBarcode(svg, product.code, {
          format: product.format === "CODE128-4"
            ? "CODE128"
            : product.format,
          lineColor: "#000000",
          background: "#FFFFFF",
          width: 2,
          height: 65,
          margin: 5,
          displayValue: true,
          font: "Arial",
          fontSize: 12
        });

        const barcodeSvg = new XMLSerializer().serializeToString(svg);

        const label = `
          <div class="label">
            <strong>${escapeHtml(product.description.toUpperCase())}</strong>
            <div class="barcode">${barcodeSvg}</div>
            ${product.price ? `<span>${escapeHtml(product.price)} Kz</span>` : ""}
            ${product.batch ? `<small>${escapeHtml(product.batch)}</small>` : ""}
          </div>
        `;

        for (let i = 0; i < product.quantity; i++) {
          labels.push(label);
        }
      });

      const pageSettings = printMode === "A4"
        ? `
          @page {
            size: A4 portrait;
            margin: 4mm;
          }

          .labels {
            display: grid;
            grid-template-columns: repeat(3, 63.5mm);
            grid-auto-rows: 33.9mm;
            column-gap: 2.5mm;
            row-gap: 2.5mm;
          }

          .label {
            width: 63.5mm;
            height: 33.9mm;
          }
        `
        : `
          @page {
            size: 50mm 30mm;
            margin: 0;
          }

          .labels {
            display: block;
            width: 50mm;
          }

          .label {
            width: 50mm;
            height: 30mm;
            break-after: page;
            page-break-after: always;
          }

          .label:last-child {
            break-after: auto;
            page-break-after: auto;
          }
        `;

      const html = `
        <!doctype html>
        <html lang="pt">
        <head>
          <meta charset="UTF-8">
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <title>ZOLADI - Pré-visualização de etiquetas</title>

          <style>
            * {
              box-sizing: border-box;
            }

            body {
              margin: 0;
              padding: 20px;
              background: #eef1f8;
              font-family: Arial, sans-serif;
              color: #172039;
            }

            .preview-toolbar {
              max-width: 1100px;
              margin: 0 auto 20px;
              padding: 15px 20px;
              background: #10172d;
              color: white;
              border-radius: 12px;
              display: flex;
              justify-content: space-between;
              align-items: center;
              gap: 15px;
            }

            .preview-toolbar strong {
              display: block;
              font-size: 15px;
              margin-bottom: 5px;
            }

            .preview-toolbar span {
              font-size: 11px;
              color: #aebbd6;
            }

            .preview-actions {
              display: flex;
              gap: 8px;
            }

            .preview-actions button {
              border: 0;
              border-radius: 8px;
              padding: 11px 15px;
              cursor: pointer;
              font-weight: bold;
              font-size: 12px;
            }

            .print-button {
              color: white;
              background: linear-gradient(105deg, #6542dc, #347de7);
            }

            .close-button {
              color: #27334d;
              background: #edf0f7;
            }

            .labels {
              width: fit-content;
              margin: 0 auto;
              padding: 4mm;
              background: white;
              box-shadow: 0 5px 25px #17264b20;
            }

            .label {
              background: #fff;
              color: #000;
              overflow: hidden;
              padding: 2mm;
              display: flex;
              flex-direction: column;
              align-items: center;
              justify-content: space-between;
              text-align: center;
              break-inside: avoid;
              page-break-inside: avoid;
              ${cutLines ? "border:0.2mm solid #aaa;" : ""}
            }

            .label strong {
              width: 100%;
              font-family: Arial, sans-serif;
              font-size: 9pt;
              line-height: 1.1;
              overflow-wrap: anywhere;
            }

            .barcode {
              width: 100%;
              display: flex;
              justify-content: center;
              align-items: center;
              overflow: hidden;
            }

            .barcode svg {
              display: block;
              max-width: 100%;
              max-height: 19mm;
              height: auto;
            }

            .label span,
            .label small {
              font-size: 7pt;
            }

            ${pageSettings}

            @media screen {
              .labels {
                gap: 2.5mm;
              }

              .label {
                margin-bottom: 2.5mm;
              }
            }

            @media print {
              body {
                padding: 0;
                margin: 0;
                background: white;
              }

              .preview-toolbar {
                display: none !important;
              }

              .labels {
                margin: 0;
                padding: 0;
                box-shadow: none;
                background: white;
              }

              .label {
                margin: 0;
              }
            }

            @media screen and (max-width: 600px) {
              .preview-toolbar {
                align-items: flex-start;
                flex-direction: column;
              }

              .preview-actions {
                width: 100%;
              }

              .preview-actions button {
                flex: 1;
              }

              .labels {
                max-width: 100%;
                overflow-x: auto;
              }
            }
          </style>
        </head>

        <body>
          <div class="preview-toolbar">
            <div>
              <strong>ZOLADI Barcode Generator</strong>
              <span>
                ${totalLabels} etiqueta(s) ·
                ${printMode === "A4" ? "A4 · 3 × 8" : "Térmico · 50 × 30 mm"}
              </span>
            </div>

            <div class="preview-actions">
              <button class="close-button" onclick="window.close()">
                Fechar
              </button>

              <button class="print-button" onclick="window.print()">
                Imprimir etiquetas
              </button>
            </div>
          </div>

          <div class="labels">
            ${labels.join("")}
          </div>
        </body>
        </html>
      `;

      const printWindow = window.open("", "_blank");

      if (!printWindow) {
        setMessage(
          "O navegador bloqueou a janela de pré-visualização. Permita pop-ups para este site."
        );
        return;
      }

      printWindow.document.open();
      printWindow.document.write(html);
      printWindow.document.close();

      setMessage(
        `Pré-visualização aberta: ${totalLabels} etiqueta(s). Confirme antes de imprimir.`
      );
    } catch (error) {
      console.error("Erro ao preparar impressão:", error);

      setMessage(
        "Ocorreu um erro ao preparar a fila de impressão. Verifique os códigos e formatos."
      );
    }
  }

  if (loading) {
    return (
      <div className="batch-manager">
        <div className="batch-empty">
          <RefreshCw size={30} />
          <b>A carregar a biblioteca...</b>
          <span>A preparar os produtos e a fila de impressão.</span>
        </div>
      </div>
    );
  }

  return (
    <div className="batch-manager">
      <div className="batch-toolbar">
        <div>
          <h2>
            {view === "import" ? "Carregar ficheiro" : "Gestão de produtos"}
          </h2>
          <p>
            {view === "import"
              ? "Importe vários produtos de uma só vez."
              : "Organize os produtos e prepare as etiquetas."}
          </p>
        </div>

        {view === "library" && (
          <button
            className="button button-primary"
            onClick={() => onNavigate("import")}
          >
            <Upload size={16} />
            Importar Excel / CSV
          </button>
        )}

        <input
          ref={fileInput}
          type="file"
          accept=".xlsx,.xls,.csv"
          hidden
          onChange={event => {
            const file = event.target.files?.[0];

            if (file) void importFile(file);

            event.target.value = "";
          }}
        />
      </div>

      {message && (
        <div className="batch-message">
          <span>{message}</span>

          <button
            onClick={() => setMessage("")}
            aria-label="Fechar mensagem"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {view === "library" && (
        <div className="batch-stats">
          <div className="batch-stat">
            <Package />
            <span>
              <b>{products.length.toLocaleString("pt-PT")}</b>
              <small>Produtos na biblioteca</small>
            </span>
          </div>

          <div className="batch-stat">
            <Barcode />
            <span>
              <b>{queue.length.toLocaleString("pt-PT")}</b>
              <small>Produtos na fila</small>
            </span>
          </div>

          <div className="batch-stat">
            <Printer />
            <span>
              <b>{totalLabels.toLocaleString("pt-PT")}</b>
              <small>Total de etiquetas</small>
            </span>
          </div>
        </div>
      )}

      {view === "import" && importRows.length === 0 && (
        <section className="panel batch-import-panel">
          <div className="batch-empty">
            <FileSpreadsheet size={36} />
            <b>Escolha um ficheiro Excel ou CSV</b>
            <span>Colunas obrigatórias: Descrição e Código.</span>
            <span>Opcionais: Formato, Quantidade, Preço e Lote.</span>

            <button
              className="button button-primary"
              onClick={() => fileInput.current?.click()}
            >
              <Upload size={16} />
              Escolher ficheiro
            </button>
          </div>
        </section>
      )}

      {view === "import" && importRows.length > 0 && (
        <section className="panel batch-import-panel">
          <div className="batch-section-heading">
            <div>
              <h3>
                <FileSpreadsheet size={18} />
                Resultado da importação
              </h3>

              <p>
                Confirme os registos antes de os adicionar à biblioteca.
              </p>
            </div>

            <button
              className="button button-ghost"
              onClick={() => {
                setImportRows([]);
                setImportPage(0);
              }}
            >
              <X size={15} />
              Fechar
            </button>
          </div>

          <div className="batch-import-summary">
            <span>
              <Check size={15} />
              {validImportCount.toLocaleString("pt-PT")} válidos
            </span>

            <span>
              <AlertTriangle size={15} />
              {invalidImportCount.toLocaleString("pt-PT")} com problemas
            </span>
          </div>

          <div className="batch-table-wrap">
            <table className="batch-table">
              <thead>
                <tr>
                  <th>Produto</th>
                  <th>Código</th>
                  <th>Formato</th>
                  <th>Estado</th>
                </tr>
              </thead>

              <tbody>
                {visibleImportRows.map(item => (
                  <tr key={item.id}>
                    <td>{item.description || "Sem descrição"}</td>
                    <td>{item.code || "—"}</td>
                    <td>{item.format}</td>
                    <td>
                      {item.valid ? (
                        <span className="batch-valid">
                          <Check size={14} />
                          Válido
                        </span>
                      ) : (
                        <span
                          className="batch-invalid"
                          title={item.error}
                        >
                          <AlertTriangle size={14} />
                          {item.error}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <Pagination
            page={importPage}
            total={importRows.length}
            onChange={setImportPage}
          />

          <div className="batch-actions">
            <button
              className="button button-primary"
              onClick={() => void confirmImport()}
              disabled={!validImportCount}
            >
              <Check size={16} />
              Importar {validImportCount.toLocaleString("pt-PT")} produto(s) válido(s)
            </button>
          </div>
        </section>
      )}

      {view === "library" && (
        <>
          <div className="batch-tabs">
            <button
              className={activeTab === "library" ? "active" : ""}
              onClick={() => setActiveTab("library")}
            >
              <Package size={16} />
              Biblioteca ({products.length.toLocaleString("pt-PT")})
            </button>

            <button
              className={activeTab === "queue" ? "active" : ""}
              onClick={() => setActiveTab("queue")}
            >
              <Printer size={16} />
              Fila de impressão ({queue.length.toLocaleString("pt-PT")})
            </button>
          </div>

          {activeTab === "library" ? (
            <section className="panel batch-library-panel">
              <div className="batch-section-heading">
                <div>
                  <h3>Biblioteca de produtos</h3>
                  <p>Pesquise pelo nome ou pelo código de barras.</p>
                </div>

                <button
                  className="button button-secondary"
                  onClick={selectAllVisible}
                  disabled={!filteredProducts.length}
                >
                  <Check size={15} />
                  Seleccionar visíveis
                </button>
              </div>

              <div className="batch-search">
                <Search size={17} />

                <input
                  value={search}
                  onChange={event => {
                    setSearch(event.target.value);
                    setLibraryPage(0);
                  }}
                  placeholder="Pesquisar descrição ou código..."
                />

                {search && (
                  <button
                    onClick={() => {
                      setSearch("");
                      setLibraryPage(0);
                    }}
                    aria-label="Limpar pesquisa"
                  >
                    <X size={15} />
                  </button>
                )}
              </div>

              {filteredProducts.length ? (
                <>
                  <div className="batch-product-list">
                    {visibleProducts.map(product => (
                      <div className="batch-product" key={product.id}>
                        <input
                          type="checkbox"
                          checked={selected.includes(product.id)}
                          disabled={!product.valid}
                          onChange={() => toggleSelected(product.id)}
                          aria-label={`Seleccionar ${product.description}`}
                        />

                        <div className="batch-product-icon">
                          <Barcode size={21} />
                        </div>

                        <div className="batch-product-info">
                          <b>{product.description}</b>

                          <span>
                            {product.code} · {product.format}
                          </span>

                          {!product.valid && (
                            <small className="batch-error">
                              {product.error}
                            </small>
                          )}
                        </div>

                        <label className="batch-quantity">
                          <span>Etiquetas</span>

                          <input
                            type="number"
                            min="1"
                            max="10000"
                            value={
                              productQuantityDrafts[product.id] ??
                              String(product.quantity)
                            }
                            onChange={event =>
                              updateProductQuantity(
                                product.id,
                                event.target.value
                              )
                            }
                            onBlur={() => void commitProductQuantity(product.id)}
                          />
                        </label>

                        <button
                          className="batch-icon-button danger"
                          onClick={() => void removeProduct(product.id)}
                          title="Remover produto"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    ))}
                  </div>

                  <Pagination
                    page={libraryPage}
                    total={filteredProducts.length}
                    onChange={setLibraryPage}
                  />
                </>
              ) : (
                <div className="batch-empty">
                  <Package size={32} />

                  <b>
                    {products.length
                      ? "Nenhum resultado encontrado."
                      : "A biblioteca está vazia."}
                  </b>

                  <span>
                    {products.length
                      ? "Experimente outro nome ou código."
                      : "Importe um ficheiro Excel ou CSV para começar."}
                  </span>
                </div>
              )}

              <div className="batch-bottom-actions">
                <span>
                  {selected.length.toLocaleString("pt-PT")} produto(s) seleccionado(s)
                </span>

                <button
                  className="button button-primary"
                  onClick={() => void addSelectedToQueue()}
                  disabled={!selected.length}
                >
                  <Plus size={16} />
                  Adicionar à fila
                </button>
              </div>
            </section>
          ) : (
            <section className="panel batch-queue-panel">
              <div className="batch-section-heading">
                <div>
                  <h3>Fila de impressão</h3>
                  <p>Revise as quantidades antes de imprimir.</p>
                </div>

                {queue.length > 0 && (
                  <button
                    className="button button-ghost"
                    onClick={() => void clearQueue()}
                  >
                    <Trash2 size={15} />
                    Limpar fila
                  </button>
                )}
              </div>

              {queue.length ? (
                <>
                  <div className="batch-queue-list">
                    {visibleQueue.map(item => (
                      <div className="batch-queue-item" key={item.id}>
                        <div className="batch-product-icon">
                          <Barcode size={21} />
                        </div>

                        <div className="batch-product-info">
                          <b>{item.description}</b>

                          <span>
                            {item.code} · {item.format}
                          </span>
                        </div>

                        <label className="batch-quantity">
                          <span>Quantidade</span>

                          <input
                            type="number"
                            min="1"
                            max="10000"
                            value={
                              queueQuantityDrafts[item.id] ??
                              String(item.quantity)
                            }
                            onChange={event =>
                              updateQueueQuantity(
                                item.id,
                                event.target.value
                              )
                            }
                            onBlur={() => void commitQueueQuantity(item.id)}
                          />
                        </label>

                        <button
                          className="batch-icon-button danger"
                          onClick={() => void removeQueueItem(item.id)}
                          title="Remover da fila"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    ))}
                  </div>

                  <Pagination
                    page={queuePage}
                    total={queue.length}
                    onChange={setQueuePage}
                  />

                  <div className="batch-print-settings">
                    <label>
                      <span>Formato de impressão</span>

                      <select
                        value={printMode}
                        onChange={event =>
                          setPrintMode(
                            event.target.value as "A4" | "THERMAL"
                          )
                        }
                      >
                        <option value="A4">
                          A4 · 3 × 8 etiquetas
                        </option>

                        <option value="THERMAL">
                          Rolo térmico · 50 × 30 mm
                        </option>
                      </select>
                    </label>

                    <label className="batch-cut-option">
                      <input
                        type="checkbox"
                        checked={cutLines}
                        onChange={event =>
                          setCutLines(event.target.checked)
                        }
                      />

                      Mostrar linhas de corte
                    </label>
                  </div>

                  <div className="batch-total">
                    <span>Total de etiquetas</span>
                    <b>{totalLabels.toLocaleString("pt-PT")}</b>
                  </div>

                  <div className="batch-actions">
                    <button
                      className="button button-primary"
                      onClick={printQueue}
                    >
                      <Printer size={16} />
                      Pré-visualizar e imprimir
                    </button>
                  </div>
                </>
              ) : (
                <div className="batch-empty">
                  <Printer size={32} />

                  <b>A fila de impressão está vazia.</b>

                  <span>
                    Seleccione produtos na biblioteca e adicione-os à fila.
                  </span>

                  <button
                    className="button button-primary"
                    onClick={() => setActiveTab("library")}
                  >
                    <Package size={16} />
                    Abrir biblioteca
                  </button>
                </div>
              )}
            </section>
          )}
        </>
      )}

      <div className="batch-footer-note">
        <RefreshCw size={14} />
        Os produtos e a fila ficam guardados neste navegador através do IndexedDB.
      </div>
    </div>
  );
}