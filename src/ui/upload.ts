// Sends files to the site. Large ones go in pieces, with progress.
import { MEDIA } from "../content/paths.ts";
import { existingFile, addFile, cancelUpload, finishUpload, type Result, startUpload } from "../server/api.ts";

const VIDEO = /^video\//;
/** What most phones and screens can show; tried in turn until the file is small enough. */
const WIDTHS = [2400, 1600, 1000];

/** Makes a photo or screenshot fit. Files that can't be made smaller are returned as they are. */
async function shrink(file: File, largest: number) {
  if (file.size <= largest || !/^image\/(png|jpeg|webp|avif)$/.test(file.type)) return file;
  const image = await createImageBitmap(file);
  for (const width of WIDTHS) {
    const scale = Math.min(1, width / image.width);
    const canvas = new OffscreenCanvas(Math.round(image.width * scale), Math.round(image.height * scale));
    canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
    // Safari can't write WebP and answers with a PNG.
    let blob = await canvas.convertToBlob({ type: "image/webp", quality: 0.85 });
    if (blob.type !== "image/webp") blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 });
    if (blob.size > largest) continue;
    return new File([blob], file.name.replace(/\.[^.]+$/, `.${blob.type.slice(6).replace("jpeg", "jpg")}`), { type: blob.type });
  }
  return file;
}

/** The size on screen lets pages reserve the space before the video loads. */
function measure(file: File): Promise<{ width: number; height: number }> {
  const none = { width: 0, height: 0 };
  if (!VIDEO.test(file.type)) return Promise.resolve(none);
  return new Promise((resolve) => {
    const video = document.createElement("video");
    const finish = (size: typeof none) => {
      URL.revokeObjectURL(video.src);
      resolve(size);
    };
    video.preload = "metadata";
    video.onloadedmetadata = () => finish({ width: video.videoWidth, height: video.videoHeight });
    video.onerror = () => finish(none);
    video.src = URL.createObjectURL(file);
  });
}

const ATTEMPTS = 3;

/** Sends one piece. XMLHttpRequest, because fetch does not report progress. */
function sendPiece(url: string, data: Blob, signal: AbortSignal, onProgress: (sent: number) => void) {
  return new Promise<Result<string>>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", url);
    request.upload.onprogress = ({ loaded }) => onProgress(loaded);
    request.onerror = () => reject(new Error("No connection"));
    request.onload = () => {
      if (request.status === 200) resolve({ ok: true, value: request.responseText });
      else if (request.status < 500) resolve({ ok: false, problem: request.responseText });
      else reject(new Error(request.responseText));
    };
    signal.throwIfAborted();
    const stop = () => request.abort();
    signal.addEventListener("abort", stop, { once: true });
    request.onabort = () => reject(signal.reason);
    request.onloadend = () => signal.removeEventListener("abort", stop);
    request.send(data);
  });
}

async function sendWithRetries(...args: Parameters<typeof sendPiece>) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await sendPiece(...args);
    } catch (error) {
      if (args[2].aborted || attempt === ATTEMPTS) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
    }
  }
}

/** Files up to this size are sent whole. */
const WHOLE = 4_000_000;

export async function sendFile(
  folder: string,
  original: File,
  largest: number,
  signal: AbortSignal,
  onProgress: (percent: number) => void,
): Promise<Result<string>> {
  const file = await shrink(original, largest).catch(() => original);
  if (folder !== MEDIA) {
    const exists = await existingFile({ data: { path: folder + file.name }, signal });
    if (!exists.ok) return exists;
    if (exists.value && !window.confirm("Replace " + file.name + "? The previous file will go to trash. A published replacement is immediately public."))
      return { ok: false, problem: "Replacement cancelled." };
  }
  const size = await measure(file);
  signal.throwIfAborted();
  if (file.size <= WHOLE) {
    const data = new FormData();
    for (const [name, value] of Object.entries({ folder, ...size })) data.set(name, String(value));
    data.set("file", file);
    return addFile({ data, signal });
  }
  const started = await startUpload({ data: { folder, name: file.name, type: file.type, size: file.size, ...size } });
  if (!started.ok) return started;
  const { id, part } = started.value;
  try {
    const tags: string[] = [];
    for (let at = 0; at < file.size; at += part) {
      const sent = await sendWithRetries(`/api/upload/${id}/${tags.length + 1}`, file.slice(at, at + part), signal, (loaded) =>
        onProgress(Math.floor((100 * (at + loaded)) / file.size)),
      );
      if (!sent.ok) return sent;
      tags.push(sent.value);
    }
    signal.throwIfAborted();
    return await finishUpload({ data: { id, tags } });
  } finally {
    if (signal.aborted) await cancelUpload({ data: { id } }).catch(() => {});
  }
}
