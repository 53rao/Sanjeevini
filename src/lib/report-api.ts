import type { QueuedReport } from "./report-queue";

const apiBase = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");
const apiKey = process.env.NEXT_PUBLIC_API_KEY;

export function reportApiConfigured(): boolean {
  return Boolean(apiBase && apiKey);
}

export async function compressPhoto(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/")) throw new Error("Choose an image file.");
  if (file.size > 40 * 1024 * 1024) throw new Error("Choose a photo smaller than 40 MB.");
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser cannot process the photo.");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const qualities = [0.88, 0.8, 0.72, 0.64];
    for (const quality of qualities) {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
      if (blob && blob.size <= 8 * 1024 * 1024) return blob;
    }
    throw new Error("This photo is still too large after compression. Choose another photo.");
  } finally {
    bitmap.close();
  }
}

async function apiRequest(path: string, init: RequestInit = {}) {
  if (!apiBase || !apiKey) throw new Error("Report upload is not configured for this site yet.");
  const response = await fetch(`${apiBase}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", "X-Api-Key": apiKey, ...init.headers },
  });
  const value = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof value.error === "string" ? value.error : `Report API returned ${response.status}`);
  return value as Record<string, unknown>;
}

type PresignedPost = { url: string; fields: Record<string, string>; key: string };
type PresignResponse = { reportId: string; uploads: { main: PresignedPost; closeup?: PresignedPost } };

export async function requestReportUploads(report: QueuedReport): Promise<PresignResponse> {
  return await apiRequest("/reports", {
    method: "POST",
    body: JSON.stringify({
      reportId: report.id,
      mainSizeBytes: report.main.size,
      closeupSizeBytes: report.closeup?.size,
      latitude: report.latitude,
      longitude: report.longitude,
      note: report.note,
    }),
  }) as unknown as PresignResponse;
}

export async function uploadPresignedPost(post: PresignedPost, blob: Blob): Promise<void> {
  const form = new FormData();
  Object.entries(post.fields).forEach(([key, value]) => form.append(key, value));
  form.append("file", blob, "report.jpg");
  const response = await fetch(post.url, { method: "POST", body: form });
  if (!response.ok) throw new Error(`Photo upload returned ${response.status}`);
}

export type ReportStatusResponse = { reportId: string; status: "processing" | "auto" | "pending" | "retake"; species?: string; mainPhotoUploaded?: boolean };

export async function fetchReportStatus(reportId: string): Promise<ReportStatusResponse> {
  return await apiRequest(`/reports/${encodeURIComponent(reportId)}`) as unknown as ReportStatusResponse;
}
