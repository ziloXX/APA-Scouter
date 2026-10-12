import type { IncomingMessage, ServerResponse } from "node:http";
import { gzip as gzipCallback } from "node:zlib";
import { promisify } from "node:util";

const gzip = promisify(gzipCallback);

function acceptsGzip(header = ""): boolean {
  const encodings = new Map(
    header
      .toLowerCase()
      .split(",")
      .map((entry) => {
        const [name, ...params] = entry.trim().split(";");
        const quality = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
        const q = quality === undefined ? 1 : Number(quality.slice(2));
        return [name.trim(), Number.isFinite(q) && q > 0 && q <= 1];
      }),
  );
  return encodings.get("gzip") ?? encodings.get("*") ?? false;
}

/** Comprime fuera del event loop, solo si ahorra bytes y el cliente lo acepta. */
export async function sendBody(res: ServerResponse, body: string | Buffer, compressible = true) {
  let data = body;
  if (compressible) {
    res.setHeader("vary", "Accept-Encoding");
    if (Buffer.byteLength(body) >= 1024 && acceptsGzip(res.req?.headers["accept-encoding"])) {
      const compressed = await gzip(body).catch(() => null);
      if (compressed && compressed.length < Buffer.byteLength(body)) {
        data = compressed;
        res.setHeader("content-encoding", "gzip");
      }
    }
  }
  res.setHeader("content-length", Buffer.byteLength(data));
  res.end(res.req?.method === "HEAD" ? undefined : data);
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export function json(res: ServerResponse, status: number, payload: unknown) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  return sendBody(res, JSON.stringify(payload));
}

/** Limita los bytes antes de decodificar: nunca guarda en memoria un pedido sin tope. */
export async function readJson(req: IncomingMessage, limit = 8 * 1024 * 1024): Promise<Record<string, any>> {
  if (req.method !== "POST") throw new HttpError(405, "Usá POST para este endpoint");
  if (req.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new HttpError(415, "Se requiere application/json");
  }
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    let failed = false;
    const fail = (error: Error) => {
      if (failed) return;
      failed = true;
      chunks.length = 0;
      reject(error);
    };
    req.on("data", (chunk: Buffer) => {
      if (failed) return; // Drain the request without retaining the excess bytes.
      size += chunk.length;
      if (size > limit) return fail(new HttpError(413, "Solicitud demasiado grande"));
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (failed) return;
      try {
        const value: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
        resolve(value as Record<string, unknown>);
      } catch {
        fail(new HttpError(400, "Se requiere un objeto JSON válido"));
      }
    });
    req.on("error", fail);
    req.on("aborted", () => fail(new HttpError(400, "Solicitud interrumpida")));
  });
}

export function positiveInteger(value: unknown, name: string, max = Number.MAX_SAFE_INTEGER): asserts value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new HttpError(400, `${name} debe ser un entero entre 1 y ${max}`);
  }
}

export function requireText(value: unknown, name: string, max = 256): asserts value is string {
  if (typeof value !== "string" || !value.trim() || value.length > max) {
    throw new HttpError(400, `${name} inválido`);
  }
}
