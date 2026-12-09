/**
 * Minimal PDF 1.4 writer: text only, standard Helvetica fonts (no embedding), A4 pages,
 * automatic page breaks, WinAnsi (Latin-1) text. Enough for a one-to-three page report
 * without a PDF dependency (ADR-0022).
 */
export type Block =
  | { kind: "title"; text: string }
  | { kind: "heading"; text: string }
  | { kind: "text"; text: string; muted?: boolean }
  | { kind: "row"; cells: string[]; widths: number[]; bold?: boolean }
  | { kind: "space"; height: number };

const PAGE_W = 595;
const PAGE_H = 842;
const MARGIN = 50;

/** Latin-1 only; anything else becomes "?" (Helvetica standard encoding). */
function latin1(s: string): string {
  return s
    .replace(/[‐-―]/g, "-")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/…/g, "...")
    .replace(/[·•]/g, "·")
    .replace(/[^ -~ -ÿ]/g, "?");
}

function esc(s: string): string {
  return latin1(s).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

/** Approximate Helvetica width (average glyph ≈ 0.52 em) for wrapping. */
function wrap(text: string, size: number, width: number): string[] {
  const max = Math.max(10, Math.floor(width / (size * 0.52)));
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/)) {
      if (!word) continue;
      if ((line ? `${line} ${word}` : word).length > max && line) {
        out.push(line);
        line = word;
      } else line = line ? `${line} ${word}` : word;
      while (line.length > max) {
        out.push(line.slice(0, max));
        line = line.slice(max);
      }
    }
    out.push(line);
  }
  return out;
}

export function renderPdf(blocks: Block[], meta: { title: string; footer: string }): Buffer {
  const pages: string[][] = [[]];
  let y = PAGE_H - MARGIN;
  const ops = () => pages[pages.length - 1] as string[];
  const need = (h: number) => {
    if (y - h < MARGIN + 20) {
      pages.push([]);
      y = PAGE_H - MARGIN;
    }
  };
  const text = (s: string, x: number, size: number, bold = false, gray = false) =>
    ops().push(
      `${gray ? "0.4 g" : "0 g"} BT /${bold ? "F2" : "F1"} ${size} Tf ${x} ${y.toFixed(1)} Td (${esc(s)}) Tj ET`,
    );

  for (const b of blocks) {
    if (b.kind === "space") {
      y -= b.height;
      continue;
    }
    if (b.kind === "row") {
      need(14);
      let x = MARGIN;
      b.cells.forEach((c, i) => {
        const w = b.widths[i] ?? 100;
        text(wrap(c, 9, w - 6)[0] ?? "", x, 9, b.bold);
        x += w;
      });
      y -= 14;
      continue;
    }
    const size = b.kind === "title" ? 18 : b.kind === "heading" ? 12 : 10;
    const lines = wrap(b.text, size, PAGE_W - 2 * MARGIN);
    if (b.kind === "heading") y -= 8;
    for (const l of lines) {
      need(size + 4);
      text(l, MARGIN, size, b.kind !== "text", b.kind === "text" && b.muted);
      y -= size + 4;
    }
    if (b.kind === "title") y -= 6;
  }

  // objects: 1 catalog, 2 pages, 3 F1, 4 F2, 5 info, then (page, content) per page
  const objs: string[] = [];
  const kids = pages.map((_, i) => `${6 + i * 2} 0 R`).join(" ");
  objs.push("<< /Type /Catalog /Pages 2 0 R >>");
  objs.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  objs.push(
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
  );
  objs.push(`<< /Title (${esc(meta.title)}) /Producer (${esc(meta.footer)}) >>`);
  pages.forEach((p, i) => {
    const footer = `0.4 g BT /F1 8 Tf ${MARGIN} 30 Td (${esc(`${meta.footer} - page ${i + 1} of ${pages.length}`)}) Tj ET`;
    const stream = [...p, footer].join("\n");
    objs.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${7 + i * 2} 0 R >>`,
    );
    objs.push(`<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`);
  });
  let out = "%PDF-1.4\n%âãÏÓ\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out, "latin1"));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
