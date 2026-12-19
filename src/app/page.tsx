"use client";

/* eslint-disable @next/next/no-img-element -- direct use of the supplied WebP assets and optional S3 bucket. */
import { ChangeEvent, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import gsap from "gsap";
import { compressPhoto, fetchReportStatus, reportApiConfigured, requestReportUploads, uploadPresignedPost } from "@/lib/report-api";
import { listQueuedReports, saveQueuedReport, updateQueuedReport, type QueuedReport, type ReportStatus } from "@/lib/report-queue";
import { createReportId } from "@/lib/ids";
import { LocationPicker } from "@/components/location-picker";
import { FieldMap } from "@/components/field-map";

type Species = {
  id: string;
  name: string;
  common: string;
  family: string;
  form: string;
  region: string;
  height: string;
  spread: string;
  light: string;
  note: string;
  marks: string[];
  file: string;
  image: string;
  credit: string;
  license: string;
  source: string;
};

type NavSection = "hero" | "map" | "reports";
type Coordinates = { latitude: number; longitude: number };
type Report = {
  id: string;
  species: string;
  latitude?: number;
  longitude?: number;
  image?: string;
  note?: string;
  createdAt: string;
  status: string;
  source?: string;
  license?: string;
};

function reportStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    queued_offline: "Queued offline",
    uploading: "Uploading",
    processing: "Identifying",
    auto: "Pinned",
    reviewed: "Reviewed",
    seed: "Source record",
    pending: "Sent for review",
    retake: "Retake photo",
    upload_failed: "Upload paused",
    waiting_config: "Upload unavailable",
  };
  return labels[status] ?? status;
}

const mapDataUrl = process.env.NEXT_PUBLIC_MAP_URL || "/mock/sightings.geojson";
const mapDensityUrl = mapDataUrl.endsWith("sightings.geojson")
  ? mapDataUrl.replace(/sightings\.geojson$/, "density.json")
  : mapDataUrl.replace(/\.geojson(?:\?.*)?$/, ".density.json");
const introStorageKey = "sanjeevini:intro-complete";
let sessionIntroComplete = false;

function subscribeToIntro(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener("sanjeevini:intro", callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener("sanjeevini:intro", callback);
  };
}

function subscribeToOnline(callback: () => void) {
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => {
    window.removeEventListener("online", callback);
    window.removeEventListener("offline", callback);
  };
}

function getOnlineSnapshot() {
  return navigator.onLine;
}

function isIntroComplete() {
  if (sessionIntroComplete) return true;
  try {
    return localStorage.getItem(introStorageKey) === "true";
  } catch {
    return false;
  }
}

const base = process.env.NEXT_PUBLIC_PLANT_IMAGES_BASE_URL?.replace(/\/$/, "");
const species: Species[] = [
  {
    id: "lantana",
    name: "Lantana camara",
    common: "Common lantana",
    family: "Verbenaceae",
    form: "Shrub",
    region: "Karnataka",
    height: "2–4 m",
    spread: "Dense thickets",
    light: "Open edges",
    note: "Lantana",
    marks: ["Opposite, toothed leaves", "Flower heads change colour", "Often thorny stems"],
    file: "html-reference-1.webp",
    image: "/plants/html-reference-1.webp",
    credit: "Plant UI reference",
    license: "User-provided",
    source: "",
  },
  {
    id: "chromolaena",
    name: "Chromolaena odorata",
    common: "Siam weed",
    family: "Asteraceae",
    form: "Shrub",
    region: "Karnataka · Kerala",
    height: "Up to 3 m",
    spread: "Branching thicket",
    light: "Disturbed ground",
    note: "Siam weed",
    marks: ["Opposite, three-veined leaves", "Soft pale flower clusters", "Hairy young stems"],
    file: "html-reference-2.webp",
    image: "/plants/html-reference-2.webp",
    credit: "Plant UI reference",
    license: "User-provided",
    source: "",
  },
  {
    id: "mikania",
    name: "Mikania micrantha",
    common: "Mile-a-minute vine",
    family: "Asteraceae",
    form: "Climbing vine",
    region: "South India",
    height: "Climbing",
    spread: "Rapid cover",
    light: "Moist edges",
    note: "Mikania",
    marks: ["Opposite, heart-shaped leaves", "Twining stems", "Small pale flower clusters"],
    file: "html-reference-3.webp",
    image: "/plants/html-reference-3.webp",
    credit: "Plant UI reference",
    license: "User-provided",
    source: "",
  },
];

const introPhotos = [
  species[1].image,
  species[2].image,
  "/plants/html-reference-4.webp",
  species[0].image,
];

function photo(item: Species) {
  return base ? `${base}/${item.file}` : item.image;
}

function Icon({
  kind,
  className = "",
}: {
  kind: "leaf" | "search" | "arrow" | "camera" | "pin" | "close" | "sun" | "ruler" | "home" | "heart" | "bell";
  className?: string;
}) {
  const paths = {
    leaf: (
      <>
        <path d="M20.8 3.2C12.3 3.7 5.6 6.5 5 13.3c-.3 3 1.5 5.2 4.2 5.2 7.1-.2 10.5-7.7 11.6-15.3Z" />
        <path d="M3.5 22c3.1-6 7.3-10 13.9-13.9" />
      </>
    ),
    search: (
      <>
        <circle cx="10.8" cy="10.8" r="6.8" />
        <path d="m16 16 5 5" />
      </>
    ),
    arrow: <path d="M4 12h15m-6-6 6 6-6 6" />,
    camera: (
      <>
        <path d="M4 7h3l1.5-2h7L17 7h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z" />
        <circle cx="12" cy="13" r="3.5" />
      </>
    ),
    pin: (
      <>
        <path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z" />
        <circle cx="12" cy="10" r="2.2" />
      </>
    ),
    close: <path d="m6 6 12 12M18 6 6 18" />,
    sun: (
      <>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
      </>
    ),
    ruler: <path d="M4 20V4m0 3h5M4 12h8M4 17h5" />,
    home: <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-9.5Z" />,
    heart: (
      <path d="M12 20.5s-7-4.4-9-8.6C1.4 8.7 3.4 5 6.8 5c2 0 3.7 1.1 5.2 2.8C13.5 6.1 15.2 5 17.2 5 20.6 5 22.6 8.7 21 11.9c-2 4.2-9 8.6-9 8.6Z" />
    ),
    bell: (
      <>
        <path d="M18 8a6 6 0 0 0-12 0c0 7-3 8-3 8h18s-3-1-3-8Z" />
        <path d="M13.7 20a2 2 0 0 1-3.4 0" />
      </>
    ),
  };

  return (
    <svg
      className={`pointer-events-none shrink-0 ${className}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[kind]}
    </svg>
  );
}

export default function Home() {
  const [active, setActive] = useState(species[0]);
  const [activeNav, setActiveNav] = useState<NavSection>("hero");
  const [reportOpen, setReportOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [closeupFile, setCloseupFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [note, setNote] = useState("");
  const [reportError, setReportError] = useState("");
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const [location, setLocation] = useState<Coordinates | null>(null);
  const [latitudeInput, setLatitudeInput] = useState("");
  const [longitudeInput, setLongitudeInput] = useState("");
  const [showLocationPicker, setShowLocationPicker] = useState(false);
  const [locationState, setLocationState] = useState<"idle" | "loading" | "ready" | "denied" | "unavailable">("idle");
  const [mapReports, setMapReports] = useState<Report[]>([]);
  const [mapDensity, setMapDensity] = useState<Array<{ latitude: number; longitude: number; count: number; month: string }>>([]);
  const [queuedReports, setQueuedReports] = useState<Report[]>([]);
  const [selectedReport, setSelectedReport] = useState<string | null>(null);
  const showIntro = !useSyncExternalStore(subscribeToIntro, isIntroComplete, () => false);
  const online = useSyncExternalStore(subscribeToOnline, getOnlineSnapshot, () => true);
  const [introStep, setIntroStep] = useState(0);
  const [cameraState, setCameraState] = useState<"idle" | "ready" | "denied" | "unavailable">("idle");
  const [introMessage, setIntroMessage] = useState("");
  const [notificationsOpen, setNotificationsOpen] = useState(false);

  const stage = useRef<HTMLElement>(null);
  const introStage = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pressedOutsideRef = useRef(false);
  const previewUrls = useRef<string[]>([]);
  const queuePreviewUrls = useRef<string[]>([]);
  const syncingReports = useRef(false);

  const activeIndex = species.findIndex((item) => item.id === active.id);

  function stepSpecies(direction: -1 | 1) {
    const nextIndex = (activeIndex + direction + species.length) % species.length;
    setActive(species[nextIndex]);
  }

  const refreshQueuedReports = useCallback(async () => {
    if (typeof indexedDB === "undefined") return;
    try {
      const records = await listQueuedReports();
      queuePreviewUrls.current.forEach((url) => URL.revokeObjectURL(url));
      queuePreviewUrls.current = [];
      setQueuedReports(records.map((record) => {
        const image = URL.createObjectURL(record.main);
        queuePreviewUrls.current.push(image);
        return {
          id: record.id,
          species: record.species,
          latitude: record.latitude,
          longitude: record.longitude,
          image,
          note: record.note,
          createdAt: record.createdAt,
          status: reportStatusLabel(record.status),
        };
      }));
    } catch (error) {
      console.warn("Unable to restore queued reports", error);
    }
  }, []);

  const syncReportOutbox = useCallback(async () => {
    if (syncingReports.current || typeof navigator === "undefined" || !navigator.onLine || !reportApiConfigured()) return;
    syncingReports.current = true;
    try {
      const records = await listQueuedReports();
      for (const record of records) {
        if (["auto", "pending", "retake"].includes(record.status)) continue;
        if (["upload_failed", "waiting_config"].includes(record.status)) continue;
        if (record.uploadStage === "main_uploaded") {
          try {
            const status = await fetchReportStatus(record.id);
            const nextStatus = (status.status === "processing" ? "processing" : status.status) as ReportStatus;
            await updateQueuedReport(record.id, { status: nextStatus, species: status.species || record.species, error: undefined });
          } catch {
            // Keep the last known state; the next online pass will poll again.
          }
          continue;
        }

        if (!navigator.onLine) {
          await updateQueuedReport(record.id, { status: "queued_offline" });
          break;
        }

        try {
          const serverStatus = await fetchReportStatus(record.id);
          if (["auto", "pending", "retake"].includes(serverStatus.status)) {
            await updateQueuedReport(record.id, { status: serverStatus.status, species: serverStatus.species || record.species, uploadStage: "main_uploaded" });
            continue;
          }
          if (serverStatus.mainPhotoUploaded) {
            await updateQueuedReport(record.id, { status: "processing", uploadStage: "main_uploaded" });
            continue;
          }
          await updateQueuedReport(record.id, { status: "uploading", error: undefined });
          const presigned = await requestReportUploads(record);
          if (record.closeup && record.uploadStage === "queued" && presigned.uploads.closeup) {
            await uploadPresignedPost(presigned.uploads.closeup, record.closeup);
            await updateQueuedReport(record.id, { uploadStage: "closeup_uploaded" });
          } else if (!record.closeup && record.uploadStage === "queued") {
            await updateQueuedReport(record.id, { uploadStage: "closeup_uploaded" });
          }
          // The main photo is last because its S3-created event starts verification.
          await uploadPresignedPost(presigned.uploads.main, record.main);
          await updateQueuedReport(record.id, { uploadStage: "main_uploaded", status: "processing", error: undefined });
        } catch (error) {
          await updateQueuedReport(record.id, {
            status: navigator.onLine ? "upload_failed" : "queued_offline",
            error: error instanceof Error ? error.message : "Upload failed",
          });
        }
      }
    } catch (error) {
      console.warn("Report outbox could not be read", error);
    } finally {
      syncingReports.current = false;
      await refreshQueuedReports();
    }
  }, [refreshQueuedReports]);

  async function retryQueuedReport(reportId: string) {
    await updateQueuedReport(reportId, { status: online ? "uploading" : "queued_offline", error: undefined });
    await refreshQueuedReports();
    if (online) void syncReportOutbox();
  }

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const ctx = gsap.context(() => {
      gsap.fromTo(
        ".vertical-band",
        { y: 16, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.55, stagger: 0.09, ease: "power2.out" }
      );
    }, stage);
    return () => ctx.revert();
  }, []);

  useEffect(() => {
    if (reportOpen || showIntro || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const interval = window.setInterval(() => {
      setActive((current) => species[(species.findIndex((item) => item.id === current.id) + 1) % species.length]);
    }, 5000);
    return () => window.clearInterval(interval);
  }, [reportOpen, showIntro]);

  useEffect(() => {
    if (!showIntro || !introStage.current || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const ctx = gsap.context(() => {
      gsap.from(".intro-reveal", {
        y: 18,
        duration: 0.55,
        stagger: 0.08,
        ease: "power3.out",
        clearProps: "transform",
      });
      gsap.from(".intro-art", {
        scale: 1.035,
        duration: 0.9,
        ease: "power2.out",
        clearProps: "transform",
      });
    }, introStage);
    return () => ctx.revert();
  }, [showIntro, introStep]);

  useEffect(() => {
    void refreshQueuedReports().then(() => { if (navigator.onLine) void syncReportOutbox(); });
    if ("serviceWorker" in navigator) {
      if (process.env.NODE_ENV === "production") {
        void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((error: unknown) => console.warn("Service worker registration failed", error));
      } else {
        void navigator.serviceWorker.getRegistrations().then((registrations) => {
          registrations.forEach((registration) => { void registration.unregister(); });
        }).catch(() => {});
        if ("caches" in window) {
          void caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith("sanjeevini-shell-")).map((key) => caches.delete(key)))).catch(() => {});
        }
      }
    }
    const handleOnline = () => { void syncReportOutbox(); };
    const handleOffline = () => {
      void listQueuedReports().then(async (records) => {
        await Promise.all(records.filter((record) => record.status === "uploading" && record.uploadStage !== "main_uploaded").map((record) => updateQueuedReport(record.id, { status: "queued_offline" })));
        await refreshQueuedReports();
      });
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    const retryTimer = window.setInterval(() => { void syncReportOutbox(); }, 3500);
    const previewUrlsToRevoke = previewUrls.current;
    return () => {
      window.clearInterval(retryTimer);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      previewUrlsToRevoke.forEach((url) => URL.revokeObjectURL(url));
      queuePreviewUrls.current.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [refreshQueuedReports, syncReportOutbox]);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      fetch(mapDataUrl, { signal: controller.signal }).then((response) => {
        if (!response.ok) throw new Error(`Map data returned ${response.status}`);
        return response.json();
      }),
      fetch(mapDensityUrl, { signal: controller.signal }).then((response) => {
        if (!response.ok) throw new Error(`Density data returned ${response.status}`);
        return response.json();
      }),
    ]).then(([data, densityData]: [
      { features?: Array<{ geometry?: { coordinates?: number[] }; properties?: Record<string, unknown> }> },
      { features?: Array<{ geometry?: { coordinates?: number[] }; properties?: Record<string, unknown> }> },
    ]) => {
        const reports = (data.features ?? []).flatMap((feature, index) => {
          const coordinates = feature.geometry?.coordinates;
          if (!coordinates || coordinates.length < 2) return [];
          const properties = feature.properties ?? {};
          return [{
            id: String(properties.sightingId ?? properties.id ?? `map-${index}`),
            species: String(properties.species ?? properties.scientificName ?? "Field report"),
            longitude: Number(coordinates[0]),
            latitude: Number(coordinates[1]),
            image: typeof properties.photoUrl === "string" ? properties.photoUrl : typeof properties.imageUrl === "string" ? properties.imageUrl : undefined,
            note: typeof properties.note === "string" ? properties.note : undefined,
            createdAt: String(properties.createdAt ?? ""),
            status: String(properties.status ?? "Reported"),
            source: typeof properties.source === "string" ? properties.source : undefined,
            license: typeof properties.license === "string" ? properties.license : undefined,
          }];
        });
        setMapReports(reports);
        setMapDensity((densityData.features ?? []).flatMap((feature) => {
          const properties = feature.properties ?? {};
          const coordinates = feature.geometry?.coordinates;
          if (!coordinates || coordinates.length < 2) return [];
          const longitude = Number(coordinates[0]);
          const latitude = Number(coordinates[1]);
          const count = Number(properties.count);
          if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !Number.isFinite(count)) return [];
          return [{ latitude, longitude, count, month: String(properties.month ?? "unknown") }];
        }));
      })
      .catch((error: unknown) => {
        if (error instanceof Error && error.name !== "AbortError") console.warn("Unable to load map reports", error);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (reportOpen && !dialog.open) {
      dialog.showModal();
    } else if (!reportOpen && dialog.open) {
      dialog.close();
    }
  }, [reportOpen]);

  function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0];
    if (!chosen) return;
    if (!chosen.type.startsWith("image/")) {
      setReportError("Choose an image file.");
      return;
    }
    if (chosen.size > 40 * 1024 * 1024) {
      setReportError("Choose a photo smaller than 40 MB.");
      return;
    }
    const objectUrl = URL.createObjectURL(chosen);
    previewUrls.current.push(objectUrl);
    setPreview(objectUrl);
    setFile(chosen);
    setReportError("");
  }

  function chooseCloseup(event: ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0];
    if (!chosen) return;
    if (!chosen.type.startsWith("image/") || chosen.size > 40 * 1024 * 1024) {
      setReportError("Choose a close-up image smaller than 40 MB.");
      return;
    }
    setCloseupFile(chosen);
    setReportError("");
  }

  function closeReport() {
    setReportOpen(false);
  }

  function requestLocation() {
    if (!navigator.geolocation) {
      setLocationState("unavailable");
      return;
    }
    setLocationState("loading");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setLocation({ latitude: coords.latitude, longitude: coords.longitude });
        setLatitudeInput(coords.latitude.toFixed(6));
        setLongitudeInput(coords.longitude.toFixed(6));
        setLocationState("ready");
      },
      (error) => setLocationState(error.code === error.PERMISSION_DENIED ? "denied" : "unavailable"),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }
    );
  }

  function requestIntroLocation() {
    if (!navigator.geolocation) {
      setLocationState("unavailable");
      setIntroMessage("Location is unavailable in this browser.");
      return;
    }
    setIntroMessage("Waiting for location permission…");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setLocation({ latitude: coords.latitude, longitude: coords.longitude });
        setLatitudeInput(coords.latitude.toFixed(6));
        setLongitudeInput(coords.longitude.toFixed(6));
        setLocationState("ready");
        setIntroMessage("Location enabled.");
      },
      (error) => {
        const denied = error.code === error.PERMISSION_DENIED;
        setLocationState(denied ? "denied" : "unavailable");
        setIntroMessage(denied ? "Location skipped. You can add it later." : "Location could not be reached.");
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }
    );
  }

  async function requestCameraPermission() {
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraState("unavailable");
      setIntroMessage("Camera access is unavailable here. You can still continue.");
      return;
    }
    setIntroMessage("Waiting for camera permission…");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } } });
      stream.getTracks().forEach((track) => track.stop());
      setCameraState("ready");
      setIntroMessage("Camera enabled.");
    } catch {
      setCameraState("denied");
      setIntroMessage("Camera skipped. You can choose an image later.");
    }
  }

  const continueIntro = useCallback(() => {
    setIntroMessage("");
    if (introStep >= 3) {
      sessionIntroComplete = true;
      try { localStorage.setItem(introStorageKey, "true"); } catch { /* The intro stays dismissed for this session. */ }
      window.dispatchEvent(new Event("sanjeevini:intro"));
      return;
    }
    setIntroStep((step) => Math.min(3, step + 1));
  }, [introStep]);

  const previousIntro = useCallback(() => {
    setIntroMessage("");
    setIntroStep((step) => Math.max(0, step - 1));
  }, []);

  useEffect(() => {
    if (!showIntro) return;
    const handleIntroKey = (event: KeyboardEvent) => {
      if (event.key === "ArrowRight") {
        event.preventDefault();
        continueIntro();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        previousIntro();
      }
    };
    window.addEventListener("keydown", handleIntroKey);
    return () => window.removeEventListener("keydown", handleIntroKey);
  }, [showIntro, continueIntro, previousIntro]);

  useEffect(() => {
    if (!showIntro) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previousOverflow; };
  }, [showIntro]);

  async function prepareReport() {
    if (!file || reportSubmitting) {
      if (!file) setReportError("Add a field photograph to continue.");
      return;
    }
    setReportSubmitting(true);
    setReportError("");
    try {
      const main = await compressPhoto(file);
      const closeup = closeupFile ? await compressPhoto(closeupFile) : undefined;
      const latitude = Number(latitudeInput);
      const longitude = Number(longitudeInput);
      const hasCoordinates = latitudeInput.trim() !== "" && longitudeInput.trim() !== "" &&
        Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
      const record: QueuedReport = {
        id: createReportId(),
        species: "Pending identification",
        note: note.trim().slice(0, 500),
        latitude: hasCoordinates ? latitude : undefined,
        longitude: hasCoordinates ? longitude : undefined,
        createdAt: new Date().toISOString(),
        status: !navigator.onLine ? "queued_offline" : !reportApiConfigured() ? "waiting_config" : "uploading",
        uploadStage: "queued",
        main,
        closeup,
      };
      await saveQueuedReport(record);
      await refreshQueuedReports();
      setFile(null);
      setCloseupFile(null);
      setPreview("");
      setNote("");
      setReportOpen(false);
      if (navigator.onLine && reportApiConfigured()) void syncReportOutbox();
      else if (!reportApiConfigured()) setReportError("Upload service is not connected yet. This draft is saved on this device.");
    } catch (error) {
      setReportError(error instanceof Error ? error.message : "Could not prepare this photo.");
    } finally {
      setReportSubmitting(false);
    }
  }

  function isOutsideDialog(clientX: number, clientY: number) {
    const dialog = dialogRef.current;
    if (!dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom;
  }

  const recentReports = [...queuedReports, ...mapReports]
    .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0))
    .slice(0, 4);
  const fieldPoints = mapReports.flatMap((report) => report.latitude === undefined || report.longitude === undefined ? [] : [{
    id: report.id,
    species: report.species,
    latitude: report.latitude,
    longitude: report.longitude,
    createdAt: report.createdAt,
    status: report.status,
  }]);

  return (
    <main ref={stage} className="relative min-h-dvh bg-[#F3F5F2] text-[#181A16]">
      <div className="mx-auto flex w-full max-w-[980px] flex-col gap-6 px-4 pb-28 pt-4 sm:gap-8 sm:px-6 sm:pb-12 sm:pt-6 md:max-w-none md:gap-0 md:px-0 md:pb-0 md:pt-0">
        <header className="vertical-band flex items-center justify-between gap-3 rounded-full border border-[#E5E8E3] bg-white px-4 py-2.5 shadow-[0_8px_24px_rgba(24,26,22,0.04)] sm:px-6 md:absolute md:left-8 md:right-8 md:top-5 md:z-30 md:mx-0 md:mt-0 md:border-white/70 md:bg-white/75 md:backdrop-blur-2xl">
          <a href="#hero" className="flex min-w-0 items-center gap-3 no-underline">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[#F3F5F2] text-[#181A16]">
              <Icon kind="leaf" className="size-5" />
            </span>
            <span className="min-w-0">
              <strong className="font-primary block truncate text-base font-bold tracking-[0.06em] text-[#181A16]">
                SANJEEVINI
              </strong>
            </span>
          </a>

          <div className="font-secondary flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setReportOpen(true)}
              aria-label="Report a plant"
              title="Report a plant"
              className="grid size-11 place-items-center rounded-full bg-[#C2E62D] text-[#141712] transition hover:bg-[#B4DA1E]"
            >
              <Icon kind="camera" className="size-5" />
            </button>
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotificationsOpen((open) => !open)}
                aria-label="Notifications"
                title="Notifications"
                aria-expanded={notificationsOpen}
                className="relative grid size-11 place-items-center rounded-full border border-[#E5E8E3] bg-[#F3F5F2] text-[#181A16] transition hover:bg-[#E8EDE3]"
              >
                <Icon kind="bell" className="size-5" />
                <span className="absolute right-2.5 top-2.5 size-2 rounded-full bg-[#C2E62D] ring-2 ring-white" aria-hidden="true" />
              </button>
              {notificationsOpen && (
                <div role="status" className="absolute right-0 top-[calc(100%+10px)] z-50 w-64 max-w-[calc(100vw-2rem)] rounded-2xl border border-[#E5E8E3] bg-white p-4 shadow-[0_18px_50px_rgba(24,26,22,0.16)]">
                  <p className="m-0 text-xs font-bold tracking-[0.12em] text-[#6B7269]">NOTIFICATIONS</p>
                  <p className="mb-0 mt-1.5 text-sm text-[#566354]">No new notifications yet.</p>
                </div>
              )}
            </div>
          </div>
        </header>

        <section
          id="hero"
          aria-label="Featured invasive species"
          className="vertical-band rounded-[32px] bg-[#C2E62D] p-6 shadow-[0_18px_45px_rgba(24,26,22,0.06)] sm:rounded-[36px] sm:p-9 md:min-h-[100svh] md:rounded-none md:p-0 md:shadow-none"
        >
          <div className="flex flex-col gap-6 md:mx-auto md:grid md:min-h-[100svh] md:w-full md:max-w-[1600px] md:grid-cols-[0.9fr_1.1fr] md:items-center md:gap-10 md:px-[6vw] md:pb-10 md:pt-32">
            <div className="flex flex-col justify-between gap-6 md:min-h-[60vh] md:py-12">
              <div>
                <h1 className="font-primary m-0 text-[2.4rem] leading-[0.98] tracking-[-0.03em] sm:text-[3.2rem] md:text-[clamp(5rem,10vw,9rem)]">
                  <span className="block font-normal text-[#2D3518] md:hidden">IDENTIFY</span>
                  <span className="block font-bold text-[#11130F] md:hidden">REPORT</span>
                  <span className="block font-bold text-[#11130F] md:hidden">RESTORE</span>
                  <span className="hidden font-medium leading-[0.88] text-[#11130F] md:block">IS THIS<br />PLANT<br /><span className="font-normal text-[#2D3518]">INVASIVE?</span></span>
                </h1>
                <p className="mt-4 text-sm text-[#2A3216] md:hidden">
                  <span className="font-secondary font-medium">{active.common}</span>{" "}
                  <span className="font-primary italic">· {active.name}</span>
                </p>
                <p className="font-secondary mt-5 hidden text-xl font-semibold text-[#2A3216] md:block">{active.common}</p>
                <p className="font-primary mt-1 hidden text-lg italic text-[#49542a] md:block">{active.name}</p>
              </div>

              <div className="flex items-center justify-between gap-4 md:hidden">
                <div
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#8EA91D]/45 px-3 py-2"
                  role="group"
                  aria-label="Species selector"
                >
                  {species.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActive(item)}
                      aria-label={item.name}
                      aria-pressed={active.id === item.id}
                      className={`h-2 rounded-full transition-all ${
                        active.id === item.id ? "w-5 bg-white" : "w-2 bg-white/55 hover:bg-white/80"
                      }`}
                    />
                  ))}
                </div>

                <div className="inline-flex items-center gap-1.5 rounded-full bg-[#8EA91D]/40 p-1.5">
                  <button
                    type="button"
                    onClick={() => stepSpecies(-1)}
                    aria-label="Previous species"
                    className="grid size-12 place-items-center rounded-full bg-white text-[#181A16] shadow-sm transition hover:scale-105"
                  >
                    <Icon kind="arrow" className="size-4 rotate-180" />
                  </button>
                  <button
                    type="button"
                    onClick={() => stepSpecies(1)}
                    aria-label="Next species"
                    className="grid size-12 place-items-center rounded-full bg-[#181A16] text-white shadow-sm transition hover:scale-105"
                  >
                    <Icon kind="arrow" className="size-4" />
                  </button>
                </div>
              </div>

              <button type="button" onClick={() => setReportOpen(true)} className="hidden h-14 w-fit items-center gap-3 rounded-full bg-[#181A16] px-7 text-base font-bold text-white shadow-[0_12px_28px_rgba(24,26,22,.18)] transition hover:-translate-y-0.5 hover:bg-[#34382f] md:inline-flex"><Icon kind="camera" className="size-5"/>Check a plant<Icon kind="arrow" className="size-5"/></button>
              <button type="button" onClick={() => setReportOpen(true)} className="inline-flex h-14 items-center justify-center gap-3 rounded-full bg-[#181A16] px-6 text-base font-bold text-white shadow-[0_12px_28px_rgba(24,26,22,.18)] transition hover:bg-[#34382f] md:hidden"><Icon kind="camera" className="size-5"/>Check a plant<Icon kind="arrow" className="size-5"/></button>
            </div>

            <div className="relative mx-auto aspect-square w-full max-w-[300px] overflow-hidden rounded-[28px] bg-[#B9CEBA] shadow-[0_16px_40px_rgba(20,28,16,0.12)] sm:max-w-[340px] md:mx-0 md:aspect-[4/5] md:h-[min(78vh,780px)] md:max-w-none md:rounded-[42px]">
              <img
                key={active.id}
                src={photo(active)}
                alt={active.name}
                className="size-full object-cover object-center transition duration-500"
              />
              <span className="absolute left-3.5 top-3.5 rounded-full bg-white/85 px-3 py-1 text-[11px] font-bold text-[#181A16] backdrop-blur-md">
                {String(activeIndex + 1).padStart(2, "0")} / 03
              </span>
            </div>
          </div>
        </section>

        <section
          id="map"
          aria-label="Field reports map"
          className="relative left-1/2 w-screen -translate-x-1/2 bg-[#F3F5F2] md:left-0 md:translate-x-0"
        >
          <div className="relative h-[100svh] min-h-[100svh] w-full overflow-hidden bg-[#DDE5DD]">
            <FieldMap key={location ? `${location.latitude}-${location.longitude}` : "default"} points={fieldPoints} density={mapDensity} center={location ?? undefined} onSelect={(point) => {
              setSelectedReport(point.id);
              document.getElementById("recent-reports")?.scrollIntoView({ behavior: "smooth" });
            }} />

            <div className="absolute left-4 right-4 top-4 z-10 flex items-start justify-between gap-3 sm:left-6 sm:right-6 sm:top-6 md:left-8 md:right-8 md:top-8">
              <div className="rounded-[22px] border border-white/75 bg-white/85 px-4 py-3 shadow-lg backdrop-blur-2xl sm:px-5">
                <p className="m-0 text-[9px] font-bold tracking-[0.16em] text-[#748071]">FIELD MAP</p>
                <h2 className="m-0 mt-1 text-lg font-bold text-[#181A16] sm:text-xl">Dakshina Kannada</h2>
              </div>
              <button type="button" onClick={requestLocation} disabled={locationState === "loading"} className="inline-flex min-h-12 items-center gap-2 rounded-full bg-[#181A16]/90 px-4 text-xs font-bold text-white shadow-lg backdrop-blur-xl transition hover:bg-[#34382f] disabled:opacity-60 sm:px-5 sm:text-sm">
                <Icon kind="pin" className="size-4" />
                <span className="hidden sm:inline">{locationState === "loading" ? "Finding you…" : locationState === "ready" ? "Update location" : "Use my location"}</span>
                <span className="sm:hidden">{locationState === "loading" ? "Finding…" : locationState === "ready" ? "Located" : "Locate me"}</span>
              </button>
            </div>

            {locationState === "ready" && location && (
              <div role="status" className="absolute left-4 top-[90px] z-10 rounded-full border border-white/75 bg-white/85 px-3.5 py-2 text-[10px] font-semibold text-[#3A513C] shadow backdrop-blur-xl sm:left-6 sm:top-24 md:left-8">
                {location.latitude.toFixed(4)}, {location.longitude.toFixed(4)}
              </div>
            )}
            {locationState === "denied" && <div role="status" className="absolute left-4 top-[90px] z-10 rounded-full bg-white/90 px-3 py-2 text-[10px] text-[#6B7269] shadow sm:left-6 sm:top-24 md:left-8">Location permission denied</div>}
            {locationState === "unavailable" && <div role="status" className="absolute left-4 top-[90px] z-10 rounded-full bg-white/90 px-3 py-2 text-[10px] text-[#6B7269] shadow sm:left-6 sm:top-24 md:left-8">Location unavailable</div>}

            <button type="button" onClick={() => document.getElementById("recent-reports")?.scrollIntoView({ behavior: "smooth" })} className="absolute bottom-5 left-4 z-10 inline-flex h-12 items-center gap-2 rounded-full border border-white/80 bg-white/90 px-4 text-xs font-bold text-[#20251e] shadow-lg backdrop-blur-xl sm:bottom-7 sm:left-6 sm:px-5 md:bottom-8 md:left-8">
              Recent reports <span className="rounded-full bg-[#C2E62D] px-2 py-0.5">{recentReports.length}</span><Icon kind="arrow" className="size-4" />
            </button>
          </div>

          <section id="recent-reports" className="mx-auto max-w-[1600px] px-4 py-10 sm:px-6 md:px-10 md:py-14 lg:px-[6vw]">
            <div className="mb-5 flex items-end justify-between gap-4">
              <div><p className="m-0 text-[10px] font-bold tracking-[0.14em] text-[#6B7269]">FIELD NOTES</p><h3 className="m-0 mt-1 text-2xl font-bold text-[#181A16]">Recent reporting</h3></div>
              <span className="text-xs font-semibold text-[#6B7269]">{recentReports.length} reports</span>
            </div>
            {recentReports.length ? (
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {recentReports.map((report) => (
                  <article key={report.id} className={`overflow-hidden rounded-[26px] border bg-white shadow-sm transition ${selectedReport === report.id ? "border-[#A7C623] ring-2 ring-[#C2E62D]" : "border-[#E5E8E3]"}`}>
                    <div className="aspect-[4/3] bg-[#DCE7DC]">{report.image ? <img src={report.image} alt={report.species} className="size-full object-cover" /> : <div className="grid size-full place-items-center text-[#95A294]"><Icon kind="leaf" className="size-8" /></div>}</div>
                    <div className="p-4"><div className="flex items-center justify-between gap-3"><strong className="font-primary truncate text-base font-semibold text-[#181A16]">{report.species}</strong><span className="font-secondary shrink-0 rounded-full bg-[#F3F5F2] px-2.5 py-1 text-[10px] font-semibold text-[#566354]">{reportStatusLabel(report.status)}</span></div>{report.note && <p className="font-secondary mt-2 line-clamp-2 text-xs text-[#6B7269]">{report.note}</p>}<small className="font-secondary mt-3 block text-[10px] text-[#8a9188]">{report.createdAt ? new Date(report.createdAt).toLocaleDateString() : "Date unavailable"}{report.source ? ` · ${report.source}` : ""}{report.license ? ` · ${report.license}` : ""}</small>{["Upload paused", "Upload unavailable"].includes(report.status) && <button type="button" onClick={() => void retryQueuedReport(report.id)} className="mt-3 min-h-10 rounded-full bg-[#EAF1DF] px-4 text-xs font-bold text-[#344A34]">Retry upload</button>}</div>
                  </article>
                ))}
              </div>
            ) : (
              <div className="flex flex-col items-start gap-4 rounded-[26px] border border-dashed border-[#C8D0C5] bg-white/70 p-6 sm:flex-row sm:items-center sm:justify-between"><span className="text-sm text-[#6B7269]">No reports yet.</span><button type="button" onClick={() => setReportOpen(true)} className="inline-flex h-11 items-center gap-2 rounded-full bg-[#C2E62D] px-5 text-xs font-bold text-[#181A16]">Add a report <Icon kind="arrow" className="size-4" /></button></div>
            )}
          </section>
        </section>

        <footer className="flex flex-wrap items-center justify-between gap-2 px-2 text-xs text-[#6B7269]">
          <span>SANJEEVINI · IDENTIFY · REPORT · RESTORE</span>
          <span className="flex items-center gap-3">
            <span>SPECIES CANDIDATES · HUMAN REVIEW REQUIRED</span>
            <a href="/review" className="font-semibold text-[#2B3B2D] underline decoration-[#B7C3B4] underline-offset-4 hover:text-[#181A16]">
              Reviewer sign in
            </a>
          </span>
        </footer>
      </div>

      {!showIntro && <nav
        aria-label="Main navigation"
        className="fixed bottom-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-full border border-white/70 bg-[#DCE0DC]/85 p-1.5 shadow-[0_14px_34px_rgba(24,26,22,0.16)] backdrop-blur-xl md:hidden"
      >
        <a
          href="#hero"
          onClick={() => setActiveNav("hero")}
          aria-label="Featured specimen"
          className={`grid size-12 place-items-center rounded-full transition ${
            activeNav === "hero" ? "bg-[#C2E62D] text-[#141712]" : "text-[#2A3027]"
          }`}
        >
          <Icon kind="home" className="size-5" />
        </a>
        <a
          href="#map"
          onClick={() => setActiveNav("map")}
          aria-label="Field map"
          className={`grid size-12 place-items-center rounded-full transition ${
            activeNav === "map" ? "bg-[#C2E62D] text-[#141712]" : "text-[#2A3027]"
          }`}
        >
          <Icon kind="pin" className="size-5" />
        </a>
        <a
          href="#recent-reports"
          onClick={() => setActiveNav("reports")}
          aria-label="Recent reports"
          className={`grid size-12 place-items-center rounded-full transition ${
            activeNav === "reports" ? "bg-[#C2E62D] text-[#141712]" : "text-[#2A3027]"
          }`}
        >
          <Icon kind="leaf" className="size-5" />
        </a>
        <button
          type="button"
          onClick={() => setReportOpen(true)}
          aria-label="New field report"
          className="grid size-12 place-items-center rounded-full text-[#2A3027] transition hover:bg-white/60"
        >
          <Icon kind="camera" className="size-5" />
        </button>
      </nav>}

      {showIntro && (
        <div ref={introStage} className="fixed inset-0 z-[100] overflow-y-auto bg-[#101512] text-white" role="dialog" aria-modal="true" aria-labelledby="intro-title">
          <img key={introStep} src={introPhotos[introStep]} alt="" aria-hidden="true" className="intro-art pointer-events-none fixed inset-0 size-full object-cover object-center" />
          <div className="pointer-events-none fixed inset-0 bg-[linear-gradient(180deg,rgba(8,12,10,.64)_0%,rgba(8,12,10,.10)_38%,rgba(8,12,10,.28)_62%,rgba(8,12,10,.78)_100%)]" />
          <div className="relative z-10 mx-auto flex min-h-[100dvh] w-full max-w-[1600px] flex-col px-5 pb-[max(24px,env(safe-area-inset-bottom))] pt-[max(24px,env(safe-area-inset-top))] sm:px-9 md:px-[6vw] md:pt-10">
            <div className="intro-reveal flex items-center justify-end gap-2.5" aria-label={`Page ${introStep + 1} of 4`}>
              {[0, 1, 2, 3].map((step) => <span key={step} className={`h-2 rounded-full transition-all duration-300 ${step === introStep ? "w-7 bg-white" : "w-2 bg-white/50"}`} />)}
            </div>

            <section className="intro-reveal mt-[8vh] max-w-[940px] md:mt-[7vh]">
              {introStep === 0 && <>
                <h1 id="intro-title" className="m-0 max-w-[11ch] text-[clamp(2.8rem,8.5vw,7.8rem)] font-semibold leading-[0.96] tracking-[-0.045em] text-white drop-shadow-[0_3px_22px_rgba(0,0,0,.25)]">Protect our native ecosystems</h1>
                <p className="mb-0 mt-5 text-[clamp(1.1rem,2vw,1.6rem)] font-medium tracking-[-0.02em] text-white/90">Identify. Report. Restore.</p>
              </>}
              {introStep === 1 && <>
                <h1 id="intro-title" className="m-0 max-w-[10ch] text-[clamp(2.8rem,8.5vw,7.8rem)] font-semibold leading-[0.96] tracking-[-0.045em] text-white drop-shadow-[0_3px_22px_rgba(0,0,0,.25)]">Add your field location</h1>
                <p className="mb-0 mt-5 max-w-xl text-[clamp(1rem,2vw,1.35rem)] font-medium leading-snug text-white/90">Location places your plant report on the local field map.</p>
              </>}
              {introStep === 2 && <>
                <h1 id="intro-title" className="m-0 max-w-[10ch] text-[clamp(2.8rem,8.5vw,7.8rem)] font-semibold leading-[0.96] tracking-[-0.045em] text-white drop-shadow-[0_3px_22px_rgba(0,0,0,.25)]">Take a plant photo</h1>
                <p className="mb-0 mt-5 max-w-xl text-[clamp(1rem,2vw,1.35rem)] font-medium leading-snug text-white/90">Use your camera to document a field sighting.</p>
              </>}
              {introStep === 3 && <>
                <h1 id="intro-title" className="m-0 max-w-[10ch] text-[clamp(2.8rem,8.5vw,7.8rem)] font-semibold leading-[0.96] tracking-[-0.045em] text-white drop-shadow-[0_3px_22px_rgba(0,0,0,.25)]">Join the field network</h1>
                <p className="mb-0 mt-5 max-w-xl text-[clamp(1rem,2vw,1.35rem)] font-medium leading-snug text-white/90">Create an account or continue as a guest.</p>
              </>}
            </section>

            <div className="mt-auto pb-2 md:pb-5">
              {introMessage && <p role="status" className="intro-reveal mb-3 max-w-2xl rounded-2xl border border-white/25 bg-black/25 px-4 py-3 text-sm text-white backdrop-blur-xl">{introMessage}</p>}
              {introStep === 3 ? (
                <div className="relative z-20 flex flex-col gap-3 rounded-[30px] border border-white/25 bg-white/20 p-4 shadow-[0_18px_70px_rgba(0,0,0,.2)] sm:flex-row sm:p-5">
                  <button type="button" onClick={() => setIntroMessage("Account sign-up is not connected yet.")} className="min-h-[58px] flex-1 touch-manipulation rounded-full border border-white/45 bg-white/20 px-5 text-base font-semibold text-white transition hover:bg-white/30">Create account</button>
                  <button type="button" onClick={continueIntro} className="min-h-[58px] flex-1 touch-manipulation rounded-full bg-white/90 px-5 text-base font-bold text-[#202a24] shadow-lg transition hover:bg-white">Continue as guest</button>
                </div>
              ) : (
                <div className="relative z-20 flex items-center gap-2.5 rounded-[30px] border border-white/25 bg-white/20 p-3 shadow-[0_18px_70px_rgba(0,0,0,.2)] sm:gap-3 sm:p-4">
                  <button type="button" onClick={introStep === 0 ? continueIntro : previousIntro} aria-label={introStep === 0 ? "Get started" : "Previous introduction page"} className="grid size-12 shrink-0 touch-manipulation place-items-center rounded-full border border-white/35 bg-white/20 text-white transition hover:bg-white/30 sm:size-14"><Icon kind="arrow" className="size-5 rotate-180 sm:size-6" /></button>
                  <button type="button" onClick={introStep === 0 ? continueIntro : introStep === 1 ? requestIntroLocation : requestCameraPermission} disabled={introStep === 1 && locationState === "loading"} className="min-h-[54px] flex-1 touch-manipulation rounded-full bg-white/30 px-4 text-sm font-semibold text-white shadow-inner transition hover:bg-white/40 disabled:opacity-60 sm:min-h-[60px] sm:text-base">
                    {introStep === 0 ? "Get started" : introStep === 1 ? locationState === "loading" ? "Finding location…" : locationState === "ready" ? "Location enabled" : "Allow location" : cameraState === "ready" ? "Camera enabled" : "Allow camera"}
                  </button>
                  <button type="button" onClick={continueIntro} aria-label="Next introduction page" className="grid size-12 shrink-0 touch-manipulation place-items-center rounded-full border border-white/35 bg-white/30 text-white transition hover:bg-white/50 sm:size-14"><Icon kind="arrow" className="size-5 sm:size-6" /></button>
                </div>
              )}
              {introStep > 0 && introStep < 3 && <button type="button" onClick={continueIntro} className="relative z-20 mx-auto mt-3 block min-h-10 touch-manipulation rounded-full px-5 text-xs font-semibold text-white/85 transition hover:text-white">Skip for now</button>}
              {introStep === 3 && <p className="intro-reveal mb-0 mt-3 text-center text-[10px] text-white/70">Account creation will be available soon.</p>}
            </div>
          </div>
        </div>
      )}

      <dialog
        ref={dialogRef}
        aria-labelledby="report-title"
        closedby="any"
        onClose={closeReport}
        onPointerDown={(event) => {
          pressedOutsideRef.current = isOutsideDialog(event.clientX, event.clientY);
        }}
        onPointerUp={(event) => {
          if (pressedOutsideRef.current && isOutsideDialog(event.clientX, event.clientY)) {
            closeReport();
          }
          pressedOutsideRef.current = false;
        }}
        className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-[30px] border border-[#E5E8E3] bg-white p-5 text-[#181A16] shadow-[0_25px_100px_rgba(14,20,14,0.28)] sm:p-6"
      >
        <div className="mb-5 flex items-start justify-between gap-3">
          <div>
            <p className="m-0 text-[10px] font-bold tracking-[0.14em] text-[#6B7269]">FIELD REPORT</p>
            <h1 id="report-title" className="m-0 mt-1 text-2xl font-extrabold text-[#181A16]">
              New observation
            </h1>
          </div>
          <button
            type="button"
            onClick={closeReport}
            aria-label="Close"
            className="grid size-11 place-items-center rounded-full bg-[#F3F5F2] text-[#181A16] transition hover:bg-[#E7EBE5]"
          >
            <Icon kind="close" className="size-4" />
          </button>
        </div>

        <div role="status" className={`mb-4 rounded-full px-3 py-2 text-[11px] font-semibold ${online ? "bg-[#EEF6E5] text-[#45633C]" : "bg-[#FFF1D6] text-[#805600]"}`}>
          {online ? "Online · reports send when you continue" : "Offline · report saved on this device"}
        </div>

        <label className="relative flex min-h-40 cursor-pointer flex-col items-center justify-center gap-2 overflow-hidden rounded-[22px] border border-dashed border-[#B7C3B4] bg-[#F4F6F3] text-[#2A3027]">
          {preview ? (
            <img src={preview} alt="Field photograph preview" className="absolute inset-0 size-full object-cover" />
          ) : (
            <>
              <span className="grid size-11 place-items-center rounded-full bg-white text-[#181A16] shadow-sm">
                <Icon kind="camera" className="size-5" />
              </span>
              <strong className="text-xs font-bold">Add a field photograph</strong>
              <small className="text-[11px] text-[#6B7269]">Choose or take a photo</small>
            </>
          )}
          <input
            type="file"
            accept="image/*"
            capture="environment"
            onChange={chooseFile}
            className="absolute inset-0 cursor-pointer opacity-0"
          />
        </label>

        <label className="mt-3 flex cursor-pointer items-center justify-between gap-3 rounded-[18px] border border-[#E5E8E3] bg-[#F8F9F7] px-4 py-3 text-xs text-[#454C43]">
          <span>{closeupFile ? "Close-up added" : "Add an optional close-up"}</span>
          <span className="font-bold text-[#344A34]">{closeupFile ? "Change" : "Choose"}</span>
          <input type="file" accept="image/*" capture="environment" onChange={chooseCloseup} className="sr-only" />
        </label>

        <div className="mt-4 rounded-[20px] border border-[#E5E8E3] bg-[#F8F9F7] p-4">
          <div className="flex items-center justify-between gap-3">
            <strong className="text-xs text-[#242A22]">Location</strong>
            <button type="button" onClick={requestLocation} disabled={locationState === "loading"} className="min-h-10 rounded-full bg-white px-3 text-[11px] font-bold text-[#344A34] shadow-sm disabled:opacity-60">
              {locationState === "loading" ? "Finding…" : location ? "Update GPS" : "Use GPS"}
            </button>
          </div>
          <p className="mb-2 mt-1 text-[10px] leading-relaxed text-[#788075]">You can add coordinates manually if GPS is unavailable.</p>
          <button type="button" aria-expanded={showLocationPicker} onClick={() => setShowLocationPicker((open) => !open)} className="mb-3 min-h-9 rounded-full bg-white px-3 text-[10px] font-bold text-[#344A34] shadow-sm">
            {showLocationPicker ? "Close map" : "Choose on map"}
          </button>
          {showLocationPicker && <div className="mb-3"><LocationPicker
            center={location ?? { latitude: 12.87, longitude: 74.85 }}
            selected={latitudeInput && longitudeInput ? { latitude: Number(latitudeInput), longitude: Number(longitudeInput) } : undefined}
            onSelect={(point) => {
              setLocation(point);
              setLatitudeInput(point.latitude.toFixed(6));
              setLongitudeInput(point.longitude.toFixed(6));
              setLocationState("ready");
              setShowLocationPicker(false);
            }}
          /></div>}
          <div className="grid grid-cols-2 gap-2">
            <label className="text-[10px] font-semibold text-[#6B7269]">Latitude
              <input type="number" inputMode="decimal" min="-90" max="90" step="any" value={latitudeInput} onChange={(event) => setLatitudeInput(event.target.value)} placeholder="12.87" className="mt-1 h-10 w-full rounded-xl border border-[#E5E8E3] bg-white px-3 text-xs text-[#181A16] outline-none focus:border-[#8BA827]" />
            </label>
            <label className="text-[10px] font-semibold text-[#6B7269]">Longitude
              <input type="number" inputMode="decimal" min="-180" max="180" step="any" value={longitudeInput} onChange={(event) => setLongitudeInput(event.target.value)} placeholder="74.85" className="mt-1 h-10 w-full rounded-xl border border-[#E5E8E3] bg-white px-3 text-xs text-[#181A16] outline-none focus:border-[#8BA827]" />
            </label>
          </div>
        </div>

        <label htmlFor="field-note" className="mb-2 mt-4 block text-xs font-bold text-[#181A16]">
          Field note
        </label>
        <textarea
          id="field-note"
          value={note}
          onChange={(event) => setNote(event.target.value.slice(0, 500))}
          rows={3}
          placeholder="Location or field marks"
          className="w-full resize-none rounded-[18px] border border-[#E5E8E3] bg-[#F4F6F3] p-3 text-sm text-[#181A16] outline-none placeholder:text-[#848B82] focus:border-[#6AC32E]"
        />

        <button
          type="button"
          onClick={() => void prepareReport()}
          disabled={reportSubmitting || !file}
          className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#C2E62D] text-sm font-extrabold text-[#141712] transition hover:bg-[#B4DA1E] disabled:cursor-not-allowed disabled:opacity-55"
        >
          <span>{reportSubmitting ? "Preparing photo…" : !online ? "Save report offline" : !reportApiConfigured() ? "Save on this device" : "Send report"}</span>
          <Icon kind="arrow" className="size-4" />
        </button>

        {reportError && (
          <p role="alert" className="mt-3 rounded-2xl bg-[#FFF1D6] p-3 text-xs font-medium text-[#805600]">
            {reportError}
          </p>
        )}
      </dialog>
    </main>
  );
}
