// Calls to the app through the Shopify app proxy (/apps/typetees/*).

import type { DesignDocument } from "../../app/customizer/schema";

export interface UploadResult {
  uploadId: string;
  width: number;
  height: number;
  url: string;
}

export interface SaveResult {
  designId: string;
  token: string;
  summary: string;
  properties: Record<string, string>;
}

export interface LoadedDesign {
  id: string;
  token: string;
  productId: string;
  variantId: string | null;
  status: string;
  editable: boolean;
  summary: string;
  document: DesignDocument;
  uploads: Record<string, { url: string; width: number; height: number }>;
}

export interface SavedDesignSummary {
  id: string;
  productId: string;
  summary: string;
  status: string;
  updatedAt: string;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly errors: Record<string, string> = {},
  ) {
    super(message);
  }
}

async function request<T>(url: string, init: RequestInit, timeoutMs = 20_000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: controller.signal, credentials: "same-origin", headers: { Accept: "application/json", ...(init.headers ?? {}) } });
  } catch (err) {
    throw new ApiError(
      (err as Error).name === "AbortError" ? "The request timed out. Check your connection and try again." : "Couldn't reach the store. Check your connection and try again.",
      0,
    );
  } finally {
    clearTimeout(timer);
  }
  let body: Record<string, unknown> = {};
  try {
    body = await res.json();
  } catch {
    // non-JSON error page
  }
  if (!res.ok) {
    const message =
      (typeof body.message === "string" && body.message) ||
      (typeof body.error === "string" && body.error) ||
      (res.status === 429 ? "Too many requests. Wait a moment and try again." : "Something went wrong. Please try again.");
    throw new ApiError(message, res.status, (body.errors as Record<string, string>) ?? {});
  }
  return body as T;
}

export function createApi(base: string) {
  const root = base.replace(/\/+$/, "");
  return {
    fontUrl: (id: string) => `${root}/fonts/${id}.ttf`,

    upload(file: File, productId: string) {
      const form = new FormData();
      form.set("productId", productId);
      form.set("file", file);
      return request<UploadResult>(`${root}/uploads`, { method: "POST", body: form }, 120_000);
    },

    save(input: { productId: string; variantId: string; design: DesignDocument; designId?: string | null; token?: string | null }) {
      return request<SaveResult>(`${root}/designs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
    },

    load(id: string, token: string | null) {
      const q = token ? `?token=${encodeURIComponent(token)}` : "";
      return request<LoadedDesign>(`${root}/designs/${encodeURIComponent(id)}${q}`, { method: "GET" });
    },

    duplicate(id: string, token: string | null) {
      return request<LoadedDesign>(`${root}/designs/${encodeURIComponent(id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ intent: "duplicate", token }),
      });
    },

    list(productId: string) {
      return request<{ loggedIn: boolean; designs: SavedDesignSummary[] }>(
        `${root}/designs?productId=${encodeURIComponent(productId)}`,
        { method: "GET" },
      );
    },
  };
}

export type Api = ReturnType<typeof createApi>;
