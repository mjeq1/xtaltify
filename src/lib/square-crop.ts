import sharp from "sharp";

/**
 * Recorte cuadrado inteligente de miniaturas de vídeo (solo servidor).
 *
 * Las miniaturas de YouTube usadas como portada de pistas de música son
 * 16:9 (hq720) o 4:3 (hqdefault) con la portada REAL en el centro y
 * columnas/bandas de relleno (colores difuminados) a los lados. El
 * recorte central del navegador (`object-cover`) no elimina ese relleno
 * porque la portada interior no ocupa exactamente el cuadrado central.
 *
 * Aquí se detecta el CONTENIDO real (zonas con detalle frente a zonas
 * planas/difuminadas) y se recorta primero al contenido y luego a un
 * cuadrado centrado en él. Si la imagen no tiene relleno (captura real
 * de un vídeo), el resultado es el cuadrado central — idéntico a lo que
 * el navegador ya hacía, así que nunca empeora.
 */

const ANALYSIS_WIDTH = 128;
/** energía mínima (0-255 por píxel) para considerar una columna/fila
 *  "con contenido". El relleno difuminado queda por debajo. */
const FLAT_THRESHOLD = 4;
/** ancho de la ventana que debe superar el umbral para fijar el borde. */
const EDGE_WINDOW = 4;
/** nunca recortar más de este % por lado (el relleno real es ≤ 22 %). */
const MAX_TRIM_RATIO = 0.26;
/** recorte mínimo por lado para dar el recorte por "barras". */
const MIN_TRIM_RATIO = 0.05;
/** lado máximo de salida. */
const MAX_OUT = 1000;

interface Bounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Energía por columna (gradiente horizontal acumulado). */
function columnEnergy(data: Buffer, w: number, h: number): Float64Array {
  const e = new Float64Array(w);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 1; x < w; x++) {
      e[x] += Math.abs(data[row + x] - data[row + x - 1]);
    }
  }
  return e;
}

/** Energía por fila (gradiente vertical acumulado). */
function rowEnergy(data: Buffer, w: number, h: number): Float64Array {
  const e = new Float64Array(h);
  for (let y = 1; y < h; y++) {
    for (let x = 0; x < w; x++) {
      e[y] += Math.abs(data[y * w + x] - data[(y - 1) * w + x]);
    }
  }
  return e;
}

/** Primer índice (desde un borde) cuya ventana supera el umbral.
 *  La energía llega pre-normalizada (media por píxel). */
function firstDetailed(energy: Float64Array, fromStart: boolean): number {
  const windowOk = (i: number) => {
    for (let k = 0; k < EDGE_WINDOW; k++) {
      const idx = fromStart ? i + k : i - k;
      if (idx < 0 || idx >= energy.length) return false;
      if (energy[idx] < FLAT_THRESHOLD) return false;
    }
    return true;
  };
  if (fromStart) {
    for (let i = 0; i < energy.length; i++) if (windowOk(i)) return i;
    return 0;
  }
  for (let i = energy.length - 1; i >= 0; i--) if (windowOk(i)) return i + 1;
  return energy.length;
}

/**
 * Recorta a cuadrado. Devuelve null si sharp no puede procesar la
 * imagen (el llamador debe devolver la original sin tocar).
 */
export async function squareCrop(input: Buffer): Promise<Buffer | null> {
  try {
    const base = sharp(input, { failOn: "none" });
    const meta = await base.metadata();
    if (!meta.width || !meta.height || meta.width < 8 || meta.height < 8) {
      return null;
    }

    /* Análisis en pequeño y escala de grises: suficiente para detectar
       zonas planas y barato en CPU. */
    const { data, info } = await sharp(input, { failOn: "none" })
      .grayscale()
      .resize({ width: ANALYSIS_WIDTH })
      .raw()
      .toBuffer({ resolveWithObject: true });
    const w = info.width;
    const h = info.height;

    const colE = columnEnergy(data, w, h);
    const rowE = rowEnergy(data, w, h);
    /* Normaliza por la dimensión contraria → energía media por píxel. */
    for (let i = 0; i < w; i++) colE[i] /= h;
    for (let i = 0; i < h; i++) rowE[i] /= w;

    const rawBounds = {
      left: firstDetailed(colE, true),
      right: firstDetailed(colE, false),
      top: firstDetailed(rowE, true),
      bottom: firstDetailed(rowE, false),
    };

    const scaleX = meta.width / w;
    const scaleY = meta.height / h;
    let left = rawBounds.left * scaleX;
    let right = rawBounds.right * scaleX;
    let top = rawBounds.top * scaleY;
    let bottom = rawBounds.bottom * scaleY;

    /* Guardas: contenido demasiado pequeño o recorte sospechosamente
       grande → ignorar la detección (imagen sin relleno). */
    const W = meta.width;
    const H = meta.height;
    const trimL = (left - 0) / W;
    const trimR = (W - right) / W;
    const trimT = (top - 0) / H;
    const trimB = (H - bottom) / H;
    if (
      right - left < W * 0.5 ||
      bottom - top < H * 0.5 ||
      trimL > MAX_TRIM_RATIO ||
      trimR > MAX_TRIM_RATIO ||
      trimT > MAX_TRIM_RATIO ||
      trimB > MAX_TRIM_RATIO ||
      (trimL < MIN_TRIM_RATIO && trimR < MIN_TRIM_RATIO && trimT < MIN_TRIM_RATIO && trimB < MIN_TRIM_RATIO)
    ) {
      left = 0;
      right = W;
      top = 0;
      bottom = H;
    }

    /* Cuadrado centrado en el contenido. */
    const cw = Math.round(right - left);
    const ch = Math.round(bottom - top);
    const side = Math.min(cw, ch, Math.max(W, H));
    const sqLeft = Math.round(left + (cw - side) / 2);
    const sqTop = Math.round(top + (ch - side) / 2);

    const out = sharp(input, { failOn: "none" })
      .extract({ left: sqLeft, top: sqTop, width: side, height: side })
      .flatten({ background: "#000000" })
      .jpeg({ quality: 84, chromaSubsampling: "4:2:0" });

    return side > MAX_OUT
      ? out.resize(MAX_OUT, MAX_OUT).toBuffer()
      : out.toBuffer();
  } catch {
    return null;
  }
}
