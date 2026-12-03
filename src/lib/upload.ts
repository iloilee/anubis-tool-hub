import { StreamingSha256 } from "./sha256";

export const SINGLE_UPLOAD_LIMIT = 20 * 1024 * 1024; // 20 MiB
export const MULTIPART_CHUNK_SIZE = 10 * 1024 * 1024; // 10 MiB
export const MAX_UPLOAD_SIZE = 2 * 1024 * 1024 * 1024; // 2 GiB

export interface UploadProgress {
  mode: "single" | "multipart";
  percent: number;
  loaded: number;
  total: number;
  part?: number;
  totalParts?: number;
}

export interface UploadResult {
  r2_key: string;
  filename: string;
  file_size: number;
  sha256: string;
}

function makeAbortError(): DOMException {
  return new DOMException("Đã hủy upload", "AbortError");
}

function sendXhrJson<T>(options: {
  method: "POST" | "PUT";
  url: string;
  body: FormData | ArrayBuffer;
  headers?: Record<string, string>;
  onUploadProgress?: (loaded: number, total: number) => void;
  signal?: AbortSignal;
}): Promise<T> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(makeAbortError());
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open(options.method, options.url, true);
    if (options.headers) {
      for (const [k, v] of Object.entries(options.headers)) {
        xhr.setRequestHeader(k, v);
      }
    }

    const onAbort = () => xhr.abort();
    options.signal?.addEventListener("abort", onAbort, { once: true });

    const cleanup = () => {
      options.signal?.removeEventListener("abort", onAbort);
    };

    if (options.onUploadProgress) {
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable) {
          options.onUploadProgress?.(ev.loaded, ev.total);
        }
      };
    }

    xhr.onload = () => {
      cleanup();
      let data: T & { error?: string };
      try {
        data = JSON.parse(xhr.responseText || "{}") as T & { error?: string };
      } catch {
        reject(new Error(`Máy chủ trả về phản hồi không hợp lệ (${xhr.status})`));
        return;
      }

      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new Error(data.error || `Upload thất bại (${xhr.status})`));
        return;
      }
      resolve(data);
    };

    xhr.onerror = () => {
      cleanup();
      reject(new Error("Lỗi kết nối mạng khi upload lên Cloudflare R2"));
    };

    xhr.onabort = () => {
      cleanup();
      reject(makeAbortError());
    };

    xhr.send(options.body);
  });
}

async function postJson<T>(url: string, payload: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Yêu cầu thất bại (${res.status})`);
  }
  return data;
}

/**
 * Uploads a file to Cloudflare R2: uses single-request upload for files <= 20 MiB
 * and automatic 10 MiB R2 multipart upload with streaming SHA-256 for larger files.
 */
export async function uploadFileToR2(
  file: File,
  options?: {
    onProgress?: (progress: UploadProgress) => void;
    signal?: AbortSignal;
  }
): Promise<UploadResult> {
  if (file.size <= 0) {
    throw new Error("File rỗng, vui lòng chọn file hợp lệ");
  }
  if (file.size > MAX_UPLOAD_SIZE) {
    throw new Error("File vượt quá giới hạn tối đa 2 GB cho R2 Upload");
  }

  const onProgress = options?.onProgress;
  const signal = options?.signal;

  if (file.size <= SINGLE_UPLOAD_LIMIT) {
    onProgress?.({ mode: "single", percent: 0, loaded: 0, total: file.size });
    const fd = new FormData();
    fd.append("file", file);
    const result = await sendXhrJson<UploadResult>({
      method: "POST",
      url: "/api/admin/upload",
      body: fd,
      signal,
      onUploadProgress: (loaded, total) => {
        const ratioTotal = total > 0 ? total : file.size;
        const percent = Math.min(99, Math.round((loaded / ratioTotal) * 100));
        onProgress?.({
          mode: "single",
          percent,
          loaded: Math.min(loaded, file.size),
          total: file.size,
        });
      },
    });
    onProgress?.({
      mode: "single",
      percent: 100,
      loaded: file.size,
      total: file.size,
    });
    return result;
  }

  const totalParts = Math.ceil(file.size / MULTIPART_CHUNK_SIZE);
  onProgress?.({
    mode: "multipart",
    percent: 0,
    loaded: 0,
    total: file.size,
    part: 1,
    totalParts,
  });

  const initRes = await postJson<{
    upload_id: string;
    r2_key: string;
    filename: string;
  }>(
    "/api/admin/upload/multipart/init",
    {
      filename: file.name,
      content_type: file.type || "application/octet-stream",
      file_size: file.size,
    },
    signal
  );

  const hasher = new StreamingSha256();
  const parts: Array<{ partNumber: number; etag: string }> = [];
  let uploadedBefore = 0;

  try {
    for (let index = 0; index < totalParts; index++) {
      if (signal?.aborted) {
        throw makeAbortError();
      }

      const partNumber = index + 1;
      const start = index * MULTIPART_CHUNK_SIZE;
      const end = Math.min(start + MULTIPART_CHUNK_SIZE, file.size);
      const chunkBuffer = await file.slice(start, end).arrayBuffer();
      const chunkLength = chunkBuffer.byteLength;
      hasher.update(new Uint8Array(chunkBuffer));

      const partUrl =
        `/api/admin/upload/multipart/part?key=${encodeURIComponent(initRes.r2_key)}` +
        `&uploadId=${encodeURIComponent(initRes.upload_id)}&partNumber=${partNumber}`;

      const partRes = await sendXhrJson<{ partNumber: number; etag: string }>({
        method: "PUT",
        url: partUrl,
        body: chunkBuffer,
        headers: { "Content-Type": "application/octet-stream" },
        signal,
        onUploadProgress: (loaded) => {
          const totalLoaded = Math.min(uploadedBefore + loaded, file.size);
          const percent = Math.min(99, Math.round((totalLoaded / file.size) * 100));
          onProgress?.({
            mode: "multipart",
            percent,
            loaded: totalLoaded,
            total: file.size,
            part: partNumber,
            totalParts,
          });
        },
      });

      parts.push(partRes);
      uploadedBefore += chunkLength;
      onProgress?.({
        mode: "multipart",
        percent: Math.min(99, Math.round((uploadedBefore / file.size) * 100)),
        loaded: uploadedBefore,
        total: file.size,
        part: partNumber,
        totalParts,
      });
    }

    const sha256 = hasher.digestHex();
    const completed = await postJson<UploadResult>(
      "/api/admin/upload/multipart/complete",
      {
        r2_key: initRes.r2_key,
        upload_id: initRes.upload_id,
        filename: initRes.filename,
        file_size: file.size,
        sha256,
        parts,
      },
      signal
    );

    onProgress?.({
      mode: "multipart",
      percent: 100,
      loaded: file.size,
      total: file.size,
      part: totalParts,
      totalParts,
    });
    return completed;
  } catch (err) {
    // Best-effort cleanup of R2 multipart parts on error or user cancel
    fetch("/api/admin/upload/multipart/abort", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        r2_key: initRes.r2_key,
        upload_id: initRes.upload_id,
      }),
    }).catch(() => {});
    throw err;
  }
}
