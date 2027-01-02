// Draws the picture that other sites show with a link: the entry in its tree, like on the page.
import type { Node, Site } from "../content/tree.ts";
import { CHARS, ICONS, PICTURES } from "./preview-font.ts";

const [WIDTH, HEIGHT] = [1200, 630];
/** One character of the font. */
const [ACROSS, DOWN] = [24, 56];
const [COLUMNS, ROWS] = [WIDTH / ACROSS, 10];
const MARGIN = 3;
const INNER = COLUMNS - 2 * MARGIN;
const TOP = (HEIGHT - ROWS * DOWN) / 2;
/** Share of the full brightness for summaries and dates. */
const MUTED = 0.55;

type Line = { icon?: (typeof ICONS)[number]; indent?: number; text?: string; detail?: string; muted?: boolean };

const iconOf = ({ kind }: Node): Line["icon"] =>
  (({ folder: "folder", note: "document", image: "image", video: "movie", audio: "music", page: "code", file: undefined }) as const)[kind];

const places = new Map([...CHARS].map((char, at) => [char, at]));

/** Only what the font can show. */
const known = (text: string) =>
  [...text.normalize("NFC").replace(/\s+/g, " ")]
    .filter((char) => char === " " || places.has(char))
    .join("")
    .trim();

const cut = (text: string, length: number) => (text.length > length ? `${text.slice(0, length - 1).trimEnd()}…` : text);

function wrap(text: string, most: number) {
  const lines: string[] = [];
  let rest = known(text);
  while (rest && lines.length < most) {
    const space = rest.length > INNER ? rest.lastIndexOf(" ", INNER) : -1;
    const end = rest.length <= INNER ? rest.length : space > 0 ? space : INNER;
    const isLast = lines.length === most - 1;
    lines.push(isLast && end < rest.length ? `${rest.slice(0, Math.min(end, INNER - 1)).trimEnd()}…` : rest.slice(0, end));
    rest = rest.slice(end).trimStart();
  }
  return lines;
}

/** Null if there is no page at `url`. */
export function previewLines({ name, root, nodes, meta }: Site, url: string): Line[] | null {
  const summary = (text: string, most: number) => wrap(text, most).map((text) => ({ text, muted: true }));
  const head: Line[] = [{ text: known(meta?.title || name) }, {}];
  if (url === "/") {
    const about = summary(meta?.description || root.summary, 3);
    const top = nodes.filter(({ depth, kind }) => depth === 0 && kind !== "file");
    const room = ROWS - head.length - about.length - 1;
    return [...head, ...about, {}, ...top.slice(0, room).map((node): Line => ({ icon: iconOf(node), text: node.name, detail: node.detail }))];
  }
  const node = nodes.find((each) => each.url === url);
  if (!node || node.kind === "file") return null;
  const around = nodes.filter((each) => each.kind === "folder" && each !== node && url.startsWith(each.url)).slice(-3);
  const path = [...around, node].map(
    (each, indent): Line => ({
      icon: each.kind === "folder" ? "folderOpen" : iconOf(each),
      indent,
      text: each.name,
      detail: each === node ? each.detail : "",
    }),
  );
  const heading = node.pageMeta?.title || node.title;
  const isNamed = heading !== node.name.replace(/\/$/, "");
  const title = isNamed ? wrap(heading, 2).map((text) => ({ text })) : [];
  const above = [...head, ...path, {}, ...title];
  return [...above, ...summary(node.pageMeta?.description || node.summary, Math.min(3, ROWS - above.length))];
}

async function transform(data: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream) {
  return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(stream)).arrayBuffer());
}

let pictures: Promise<Uint8Array> | undefined;
const loadPictures = () =>
  (pictures ??= transform(
    Uint8Array.from(atob(PICTURES), (char) => char.charCodeAt(0)),
    new DecompressionStream("deflate-raw"),
  ));

const CRC = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value;
});

function chunk(type: string, data: Uint8Array) {
  const bytes = new Uint8Array(data.length + 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, data.length);
  bytes.set(new TextEncoder().encode(type), 4);
  bytes.set(data, 8);
  let crc = 0xffffffff;
  for (const byte of bytes.subarray(4, -4)) crc = CRC[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  view.setUint32(bytes.length - 4, ~crc >>> 0);
  return bytes;
}

/** A PNG with 16 shades from the page's background to its brightest text. */
export async function drawPreview(lines: Line[]): Promise<Uint8Array<ArrayBuffer>> {
  const font = await loadPictures();
  // Two pixels in every byte, and one byte before each row that says it isn't filtered.
  const stride = WIDTH / 2 + 1;
  const pixels = new Uint8Array(stride * HEIGHT);
  const draw = (picture: number, column: number, row: number, shade: number) => {
    const wide = ACROSS / 2;
    for (let y = 0; y < DOWN; y++) {
      const to = (TOP + row * DOWN + y) * stride + 1 + column * wide;
      for (let x = 0; x < wide; x++) {
        const byte = font[(picture * DOWN + y) * wide + x];
        pixels[to + x] = byte && (Math.round((byte >> 4) * shade) << 4) | Math.round((byte & 15) * shade);
      }
    }
  };
  const write = (text: string, column: number, row: number, shade: number) => {
    for (const [at, char] of [...text].entries()) {
      const place = places.get(char);
      if (place !== undefined) draw(place, column + at, row, shade);
    }
  };
  for (const [row, { icon, indent = 0, text = "", detail = "", muted }] of lines.slice(0, ROWS).entries()) {
    let column = MARGIN + indent * 3;
    const name = icon === undefined ? -1 : ICONS.indexOf(icon);
    if (name !== -1) {
      for (const half of [0, 1]) draw(places.size + name * 2 + half, column + half, row, 1);
      column += 3;
    }
    const end = COLUMNS - MARGIN - (detail ? detail.length + 2 : 0);
    write(cut(known(text), end - column), column, row, muted ? MUTED : 1);
    write(detail, COLUMNS - MARGIN - detail.length, row, MUTED);
  }

  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, WIDTH);
  view.setUint32(4, HEIGHT);
  // 4 bits for each pixel, which choose a color of the palette.
  header.set([4, 3], 8);
  const palette = Uint8Array.from({ length: 48 }, (_, at) => 12 + Math.floor(at / 3) * ((250 - 12) / 15));
  const parts = [
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk("IHDR", header),
    chunk("PLTE", palette),
    chunk("IDAT", await transform(pixels, new CompressionStream("deflate"))),
    chunk("IEND", new Uint8Array()),
  ];
  return new Uint8Array(await new Blob(parts as Uint8Array<ArrayBuffer>[]).arrayBuffer());
}
