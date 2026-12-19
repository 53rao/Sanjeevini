"use client";

/* eslint-disable @next/next/no-img-element -- direct use of downloaded MIT 3D clay PNGs and specimen WebPs. */
import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import gsap from "gsap";

type SpeciesV2 = {
  id: string;
  name: string;
  common: string;
  family: string;
  form: string;
  region: string;
  height: string;
  spread: string;
  light: string;
  marks: string[];
  photo: string;
  asset3d: string;
  cardBg: string;
  badgeColor: string;
};

type CategoryFilter = "all" | "shrub" | "vine";
type NavTab = "hero" | "discover" | "scanner";

const speciesList: SpeciesV2[] = [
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
    marks: ["Opposite, toothed leaves", "Flower heads change colour", "Often thorny stems"],
    photo: "/plants/html-reference-1.webp",
    asset3d: "/v2/hibiscus-3d.png",
    cardBg: "from-[#2A3323] to-[#1A2118]",
    badgeColor: "text-[#B5F26B]",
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
    marks: ["Opposite, three-veined leaves", "Soft pale flower clusters", "Hairy young stems"],
    photo: "/plants/html-reference-2.webp",
    asset3d: "/v2/blossom-3d.png",
    cardBg: "from-[#32243B] to-[#1D1724]",
    badgeColor: "text-[#C79EFF]",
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
    marks: ["Opposite, heart-shaped leaves", "Twining stems", "Small pale flower clusters"],
    photo: "/plants/html-reference-3.webp",
    asset3d: "/v2/shamrock-3d.png",
    cardBg: "from-[#1D312C] to-[#131F1C]",
    badgeColor: "text-[#6CE8B6]",
  },
];

function Icon({
  kind,
  className = "",
}: {
  kind: "search" | "chevron" | "home" | "camera" | "grid" | "scan" | "leaf" | "heart" | "close" | "arrow";
  className?: string;
}) {
  const paths = {
    search: (
      <>
        <circle cx="10.8" cy="10.8" r="6.8" />
        <path d="m16 16 5 5" />
      </>
    ),
    chevron: <path d="m9 18 6-6-6-6" />,
    home: <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-9.5Z" />,
    camera: (
      <>
        <path d="M4 7h3l1.5-2h7L17 7h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z" />
        <circle cx="12" cy="13" r="3.5" />
      </>
    ),
    grid: (
      <>
        <rect x="3" y="3" width="7" height="7" rx="2" />
        <rect x="14" y="3" width="7" height="7" rx="2" />
        <rect x="3" y="14" width="7" height="7" rx="2" />
        <rect x="14" y="14" width="7" height="7" rx="2" />
      </>
    ),
    scan: (
      <>
        <path d="M4 8V5a1 1 0 0 1 1-1h3m8 0h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3m-8 0H5a1 1 0 0 1-1-1v-3M7 12h10" />
      </>
    ),
    leaf: (
      <>
        <path d="M20.8 3.2C12.3 3.7 5.6 6.5 5 13.3c-.3 3 1.5 5.2 4.2 5.2 7.1-.2 10.5-7.7 11.6-15.3Z" />
        <path d="M3.5 22c3.1-6 7.3-10 13.9-13.9" />
      </>
    ),
    heart: (
      <path d="M12 20.5s-7-4.4-9-8.6C1.4 8.7 3.4 5 6.8 5c2 0 3.7 1.1 5.2 2.8C13.5 6.1 15.2 5 17.2 5 20.6 5 22.6 8.7 21 11.9c-2 4.2-9 8.6-9 8.6Z" />
    ),
    close: <path d="m6 6 12 12M18 6 6 18" />,
    arrow: <path d="M4 12h15m-6-6 6 6-6 6" />,
  };

  return (
    <svg
      className={`shrink-0 ${className}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[kind]}
    </svg>
  );
}

function FloraEmblem() {
  return (
    <div className="grid size-16 place-items-center rounded-full border border-white/15 bg-gradient-to-b from-[#272D3B] to-[#1A1E28] shadow-[0_12px_28px_rgba(0,0,0,0.45)]">
      <svg viewBox="0 0 40 40" className="size-10" aria-hidden="true">
        <path d="M20 34C11 28 7 21 7 14c0-4 3-7 7-7 3 0 5 2 6 4 1-2 3-4 6-4 4 0 7 3 7 7 0 7-4 14-13 20Z" fill="#2E7D32" />
        <path d="M20 34C11 28 7 21 7 14c0-4 3-7 7-7 3 0 5 2 6 4v23Z" fill="#A6E22E" />
        <path d="M20 15l-7-4M20 21l-8-4M20 27l-6-3M20 15l7-4M20 21l8-4M20 27l6-3" stroke="#161A22" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    </div>
  );
}

function HandHoldingPlant3D({ plantSrc, compact = false }: { plantSrc: string; compact?: boolean }) {
  return (
    <div className={`relative select-none ${compact ? "h-28 w-36" : "h-56 w-64 sm:h-64 sm:w-72"}`}>
      {/* Stylized 3D purple blazer sleeve */}
      <svg
        viewBox="0 0 220 140"
        className={`absolute bottom-1 -left-4 drop-shadow-[0_14px_24px_rgba(12,8,24,0.5)] ${
          compact ? "w-24" : "w-44 sm:w-48"
        }`}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="sleeveGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#B88CFF" />
            <stop offset="55%" stopColor="#8957E5" />
            <stop offset="100%" stopColor="#5D32B8" />
          </linearGradient>
        </defs>
        <path d="M0 32 L138 66 C148 69 152 80 147 92 L136 126 C132 135 121 139 111 136 L0 108 Z" fill="url(#sleeveGrad)" />
        <circle cx="96" cy="96" r="6" fill="#C49A5B" />
        <circle cx="111" cy="100" r="6" fill="#C49A5B" />
        <circle cx="126" cy="104" r="6" fill="#C49A5B" />
      </svg>

      {/* 3D Clay Hand */}
      <img
        src="/v2/hand-clay-3d.png"
        alt=""
        className={`pointer-events-none absolute drop-shadow-[0_16px_22px_rgba(10,8,20,0.45)] ${
          compact ? "bottom-0 left-12 size-16" : "bottom-2 left-24 size-28 sm:left-28 sm:size-32"
        }`}
      />

      {/* 3D Potted Plant */}
      <img
        src={plantSrc}
        alt=""
        className={`pointer-events-none absolute drop-shadow-[0_18px_28px_rgba(10,8,20,0.55)] transition duration-500 ${
          compact ? "-top-3 left-11 size-20" : "left-24 top-1 size-36 sm:left-28 sm:size-44"
        }`}
      />
    </div>
  );
}

export default function V2Page() {
  const [active, setActive] = useState<SpeciesV2>(speciesList[0]);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [activeNav, setActiveNav] = useState<NavTab>("hero");
  const [savedIds, setSavedIds] = useState<Record<string, boolean>>({});
  const [reportOpen, setReportOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [reportReady, setReportReady] = useState(false);
  const [note, setNote] = useState("");

  const stage = useRef<HTMLElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pressedOutsideRef = useRef(false);

  const filtered = useMemo(
    () =>
      speciesList.filter((item) => {
        const matchesQuery = `${item.name} ${item.common}`.toLowerCase().includes(query.toLowerCase());
        const matchesCategory =
          category === "all" ||
          (category === "shrub" && item.form.toLowerCase().includes("shrub")) ||
          (category === "vine" && item.form.toLowerCase().includes("vine"));
        return matchesQuery && matchesCategory;
      }),
    [query, category]
  );

  const activeIndex = speciesList.findIndex((item) => item.id === active.id);
  const isSaved = Boolean(savedIds[active.id]);

  function stepSpecies(direction: -1 | 1) {
    const nextIndex = (activeIndex + direction + speciesList.length) % speciesList.length;
    setActive(speciesList[nextIndex]);
  }

  function toggleSaved(id: string) {
    setSavedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const ctx = gsap.context(() => {
      gsap.fromTo(
        ".v2-panel",
        { y: 18, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.55, stagger: 0.08, ease: "power2.out" }
      );
    }, stage);
    return () => ctx.revert();
  }, []);

  useEffect(() => {
    if (!preview) return;
    return () => URL.revokeObjectURL(preview);
  }, [preview]);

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
    setPreview(URL.createObjectURL(chosen));
    setFile(chosen);
    setReportReady(false);
  }

  function closeReport() {
    setReportOpen(false);
    setReportReady(false);
  }

  function isOutsideDialog(clientX: number, clientY: number) {
    const dialog = dialogRef.current;
    if (!dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom;
  }

  const categoryTiles: { id: CategoryFilter; label: string; img: string; bg: string }[] = [
    { id: "all", label: "ALL 03", img: "/v2/potted-plant-3d.png", bg: "bg-[#19332F] border-[#42D3B2]/30" },
    { id: "shrub", label: "SHRUBS 02", img: "/v2/hibiscus-3d.png", bg: "bg-[#26203B] border-[#B494FF]/30" },
    { id: "vine", label: "VINES 01", img: "/v2/herb-3d.png", bg: "bg-[#341F2B] border-[#F08BB4]/30" },
  ];

  return (
    <main
      ref={stage}
      style={{ colorScheme: "only dark" }}
      className="min-h-dvh bg-[#0D1017] text-[#F2F4F8] selection:bg-[#9C6BFF]/35"
    >
      <div className="mx-auto flex w-full max-w-[980px] flex-col gap-6 px-4 pb-28 pt-5 sm:gap-8 sm:px-6 sm:pb-14 sm:pt-7">
        {/* SECTION 1 — Middle Screen Theme (Hero / Splash Card) */}
        <section
          id="hero"
          aria-label="Sanjeevini Hero"
          className="v2-panel relative overflow-hidden rounded-[34px] border border-white/10 bg-[#151922] p-6 shadow-[0_24px_60px_rgba(0,0,0,0.5)] sm:p-9"
        >
          <div className="flex flex-col items-center text-center">
            <FloraEmblem />
            <div className="font-primary mt-3 flex items-center gap-1.5 text-2xl font-bold tracking-[0.18em]">
              <span className="text-[#C79EFF]">SAN</span>
              <span className="text-white">JEE</span>
              <span className="text-[#9EE84B]">VINI</span>
            </div>
            <p className="font-secondary mt-1 text-[11px] font-semibold tracking-[0.2em] text-[#8A94A6]">
              COMMUNITY FIELD NETWORK · DAKSHINA KANNADA
            </p>
          </div>

          <div className="relative mx-auto mt-6 max-w-[680px]">
            <div className="relative flex min-h-[250px] flex-col justify-end overflow-visible rounded-[28px] bg-gradient-to-br from-[#C8A2FF] via-[#9C6BFF] to-[#6E3CE0] p-5 shadow-[0_20px_50px_rgba(124,72,240,0.35)] sm:min-h-[280px] sm:p-7">
              <div className="flex flex-col items-center justify-between gap-4 md:flex-row">
                <div className="-mt-10 md:-my-8">
                  <HandHoldingPlant3D plantSrc={active.asset3d} />
                </div>

                <div className="flex flex-col items-center text-center md:items-end md:text-right">
                  <span className="rounded-full bg-[#161923]/30 px-3 py-1 text-[10px] font-bold tracking-[0.14em] text-white backdrop-blur-md">
                    {active.region}
                  </span>
                  <h2 className="font-primary m-0 mt-2 text-2xl font-bold text-[#12141C] sm:text-3xl">{active.common}</h2>
                  <p className="font-secondary m-0 text-xs font-semibold text-[#1E1B2E]/85">{active.name}</p>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between">
                <div className="flex items-center gap-1.5" role="group" aria-label="Species slides">
                  {speciesList.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActive(item)}
                      aria-label={item.name}
                      aria-pressed={active.id === item.id}
                      className={`h-2 rounded-full transition-all ${
                        active.id === item.id ? "w-5 bg-white" : "w-2 bg-white/45 hover:bg-white/75"
                      }`}
                    />
                  ))}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => stepSpecies(1)}
              aria-label="Next species"
              className="absolute -bottom-5 right-5 grid size-14 place-items-center rounded-full border-4 border-[#151922] bg-[#202532] text-white shadow-[0_10px_24px_rgba(0,0,0,0.45)] transition hover:scale-105 hover:bg-[#2A3142]"
            >
              <Icon kind="chevron" className="size-5" />
            </button>
          </div>

          <div className="mt-10 flex flex-col items-center text-center">
            <h1 className="m-0 text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
              Identify. Report. Restore.
            </h1>
            <p className="mt-2 text-xs text-[#96A0B2]">SPECIES CANDIDATES · HUMAN REVIEW REQUIRED</p>
            <button
              type="button"
              onClick={() => setReportOpen(true)}
              className="mt-5 inline-flex min-h-12 w-full max-w-[300px] items-center justify-center gap-2 rounded-full bg-[#252B39] px-6 text-sm font-bold text-white shadow-[0_10px_24px_rgba(0,0,0,0.35)] ring-1 ring-white/12 transition hover:bg-[#8A5CF6]"
            >
              <Icon kind="camera" className="size-4" />
              <span>Report a plant</span>
            </button>
          </div>
        </section>

        {/* SECTION 2 — Left Screen Theme (Discover / Invasive Candidates Grid) */}
        <section
          id="discover"
          aria-label="Species field guide"
          className="v2-panel flex flex-col gap-5 rounded-[34px] border border-white/10 bg-[#151922] p-5 shadow-[0_24px_60px_rgba(0,0,0,0.45)] sm:p-8"
        >
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="m-0 text-[11px] font-bold tracking-[0.14em] text-[#96A0B2]">REGIONAL FIELD GUIDE</p>
              <h2 className="m-0 mt-0.5 text-2xl font-extrabold text-white">Invasive candidates</h2>
            </div>
            <button
              type="button"
              onClick={() => setReportOpen(true)}
              aria-label="New field report"
              className="grid size-11 shrink-0 place-items-center rounded-full border border-white/15 bg-[#232936] text-[#C79EFF] shadow-sm transition hover:bg-[#2E3546]"
            >
              <Icon kind="leaf" className="size-5" />
            </button>
          </div>

          <div className="flex items-center gap-2 rounded-2xl border border-white/10 bg-[#1D222E] p-1.5">
            <input
              ref={searchRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search species"
              aria-label="Search species"
              className="min-w-0 flex-1 border-0 bg-transparent px-3 text-sm text-white outline-none placeholder:text-[#7D8799]"
            />
            <button
              type="button"
              onClick={() => searchRef.current?.focus()}
              aria-label="Focus search"
              className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#293040] text-white transition hover:bg-[#353E52]"
            >
              <Icon kind="search" className="size-4" />
            </button>
          </div>

          {/* 3D Clay Category Tiles */}
          <div className="grid grid-cols-3 gap-3" role="group" aria-label="Species categories">
            {categoryTiles.map((tile) => {
              const selected = category === tile.id;
              return (
                <button
                  key={tile.id}
                  type="button"
                  onClick={() => setCategory(tile.id)}
                  aria-pressed={selected}
                  className={`flex flex-col items-center justify-between gap-2 rounded-[22px] border p-3 transition hover:-translate-y-0.5 ${
                    tile.bg
                  } ${selected ? "ring-2 ring-[#C79EFF]" : "opacity-85 hover:opacity-100"}`}
                >
                  <img src={tile.img} alt="" className="size-14 object-contain drop-shadow-[0_10px_16px_rgba(0,0,0,0.45)] sm:size-16" />
                  <span className="text-[11px] font-bold tracking-[0.06em] text-white">{tile.label}</span>
                </button>
              );
            })}
          </div>

          {/* Featured 3D Banner Card */}
          <div className="relative mt-2 overflow-visible rounded-[26px] border border-white/10 bg-gradient-to-r from-[#232836] via-[#1C212D] to-[#171B24] p-5 shadow-[0_16px_36px_rgba(0,0,0,0.4)]">
            <div className="flex flex-col items-center justify-between gap-4 sm:flex-row">
              <div className="-mt-6 sm:-my-4">
                <HandHoldingPlant3D plantSrc="/v2/cactus-3d.png" compact />
              </div>

              <div className="flex flex-1 flex-col items-center text-center sm:items-end sm:text-right">
                <span className="text-[11px] font-bold tracking-[0.12em] text-[#96A0B2]">FEATURED SPECIMEN</span>
                <div className="mt-1 flex items-baseline gap-2">
                  <strong className="text-3xl font-extrabold text-[#C79EFF] sm:text-4xl">
                    {String(activeIndex + 1).padStart(2, "0")}
                  </strong>
                  <span className="text-xs font-semibold text-[#96A0B2]">/ 03</span>
                </div>
                <p className="m-0 mt-1 text-xs font-semibold text-white">
                  {active.name} · {active.region}
                </p>
                <div className="mt-3 flex items-center gap-1.5">
                  {speciesList.map((item) => (
                    <span
                      key={item.id}
                      className={`h-1.5 rounded-full ${active.id === item.id ? "w-4 bg-white" : "w-1.5 bg-white/35"}`}
                    />
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Species Grid Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {filtered.map((item) => {
              const selected = active.id === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActive(item)}
                  aria-pressed={selected}
                  className={`group relative flex min-h-[210px] flex-col justify-between overflow-hidden rounded-[24px] border bg-gradient-to-b p-0 text-left transition hover:-translate-y-0.5 ${
                    item.cardBg
                  } ${
                    selected
                      ? "border-[#C79EFF] ring-2 ring-[#C79EFF]/60 shadow-[0_14px_30px_rgba(140,92,246,0.22)]"
                      : "border-white/10"
                  }`}
                >
                  <div className="flex flex-1 items-center justify-center p-4 pb-12">
                    <img
                      src={item.asset3d}
                      alt=""
                      className="size-28 object-contain drop-shadow-[0_16px_22px_rgba(0,0,0,0.45)] transition duration-300 group-hover:scale-105"
                    />
                  </div>

                  <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 border-t border-white/10 bg-[#10131A]/75 px-4 py-3 backdrop-blur-md">
                    <div className="min-w-0">
                      <strong className="block truncate text-sm font-bold text-white">{item.common}</strong>
                      <small className="block truncate text-[11px] text-[#A2ACBE]">{item.name}</small>
                    </div>
                    <span className={`shrink-0 text-xs font-extrabold ${item.badgeColor}`}>{item.height}</span>
                  </div>
                </button>
              );
            })}
            {!filtered.length && (
              <p className="col-span-full rounded-2xl border border-white/10 bg-[#1D222E] p-5 text-sm text-[#96A0B2]">
                No matching species.
              </p>
            )}
          </div>
        </section>

        {/* SECTION 3 — Right Screen Theme (AR Specimen Scanner View) */}
        <section
          id="scanner"
          aria-label="Field specimen view"
          className="v2-panel relative flex min-h-[560px] flex-col justify-between overflow-hidden rounded-[34px] border border-white/10 bg-[#1C2029] p-5 shadow-[0_24px_60px_rgba(0,0,0,0.55)] sm:min-h-[600px] sm:p-7"
        >
          {/* Atmospheric Blurred Background Photo */}
          <img
            key={`bg-${active.id}`}
            src={active.photo}
            alt=""
            className="pointer-events-none absolute inset-0 size-full scale-110 object-cover opacity-45 blur-md"
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#151820]/70 via-[#151820]/30 to-[#11141C]/90" />

          {/* Top Bar */}
          <div className="relative z-10 flex items-center justify-between">
            <button
              type="button"
              onClick={() => stepSpecies(-1)}
              aria-label="Previous specimen"
              className="grid size-11 place-items-center rounded-2xl border border-white/15 bg-white/10 text-white backdrop-blur-md transition hover:bg-white/20"
            >
              <Icon kind="chevron" className="size-4 rotate-180" />
            </button>

            <span className="rounded-full border border-white/15 bg-black/35 px-3.5 py-1.5 text-[11px] font-bold tracking-[0.14em] text-[#E6ECF5] backdrop-blur-md">
              FIELD SPECIMEN · {String(activeIndex + 1).padStart(2, "0")} / 03
            </span>

            <button
              type="button"
              onClick={() => toggleSaved(active.id)}
              aria-label="Toggle candidate highlight"
              aria-pressed={isSaved}
              className={`grid size-11 place-items-center rounded-2xl border backdrop-blur-md transition ${
                isSaved
                  ? "border-[#C79EFF] bg-[#C79EFF]/25 text-[#E5D4FF]"
                  : "border-white/15 bg-white/10 text-white hover:bg-white/20"
              }`}
            >
              <Icon kind="heart" className="size-4" />
            </button>
          </div>

          {/* Center AR Viewfinder Frame */}
          <div className="relative z-10 my-8 flex items-center justify-center">
            <div className="relative size-[220px] overflow-hidden rounded-[26px] shadow-[0_24px_50px_rgba(0,0,0,0.45)] sm:size-[260px]">
              <img
                key={`fg-${active.id}`}
                src={active.photo}
                alt={active.name}
                className="size-full object-cover object-center"
              />
              {/* Animated Scan Beam */}
              <div className="v2-scan-beam pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-transparent via-white/35 to-white/75" />

              {/* Four Viewfinder Corner Brackets */}
              <span className="pointer-events-none absolute left-0 top-0 size-10 rounded-tl-[24px] border-l-[3px] border-t-[3px] border-white" />
              <span className="pointer-events-none absolute right-0 top-0 size-10 rounded-tr-[24px] border-r-[3px] border-t-[3px] border-white" />
              <span className="pointer-events-none absolute bottom-0 left-0 size-10 rounded-bl-[24px] border-b-[3px] border-l-[3px] border-white" />
              <span className="pointer-events-none absolute bottom-0 right-0 size-10 rounded-br-[24px] border-b-[3px] border-r-[3px] border-white" />
            </div>
          </div>

          {/* Bottom Overlapping Dark Glass Info Card */}
          <div className="relative z-10 mx-auto w-full max-w-[680px]">
            <div className="relative rounded-[24px] border border-white/15 bg-[#262B36]/85 p-4 pl-24 backdrop-blur-xl sm:p-5 sm:pl-32">
              <img
                src="/v2/potted-plant-3d.png"
                alt=""
                className="pointer-events-none absolute -bottom-2 -left-2 size-24 object-contain drop-shadow-[0_14px_24px_rgba(0,0,0,0.6)] sm:size-28"
              />

              <button
                type="button"
                onClick={() => setReportOpen(true)}
                aria-label={`Report ${active.common}`}
                className="absolute -top-5 right-5 grid size-12 place-items-center rounded-full border-2 border-white bg-[#171B23] text-white shadow-lg transition hover:scale-105 hover:bg-[#8A5CF6]"
              >
                <Icon kind="chevron" className="size-5" />
              </button>

              <div className="flex flex-wrap items-center gap-2">
                <h3 className="m-0 text-lg font-extrabold text-white sm:text-xl">{active.common}</h3>
                <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] font-bold text-[#C79EFF]">
                  Candidate
                </span>
              </div>
              <p className="m-0 mt-0.5 text-xs font-medium text-[#B8C2D4]">
                {active.name} · {active.family} · {active.region}
              </p>
              <p className="m-0 mt-2 text-xs leading-relaxed text-[#94A0B5]">
                {active.marks.join(" · ")}
              </p>
            </div>
          </div>
        </section>

        <footer className="flex flex-wrap items-center justify-between gap-2 px-2 text-xs text-[#7D8799]">
          <span>SANJEEVINI · IDENTIFY · REPORT · RESTORE</span>
          <span>SPECIES CANDIDATES · HUMAN REVIEW REQUIRED</span>
        </footer>
      </div>

      {/* Dark Floating Dock Navigation */}
      <nav
        aria-label="Main navigation"
        className="fixed bottom-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-[24px] border border-white/12 bg-[#1A1E28]/95 p-2 shadow-[0_18px_40px_rgba(0,0,0,0.6)] backdrop-blur-xl"
      >
        <a
          href="#hero"
          onClick={() => setActiveNav("hero")}
          aria-label="Hero"
          className={`grid size-12 place-items-center rounded-2xl transition ${
            activeNav === "hero" ? "bg-[#2C3344] text-white" : "text-[#8A94A6] hover:text-white"
          }`}
        >
          <Icon kind="home" className="size-5" />
        </a>
        <button
          type="button"
          onClick={() => setReportOpen(true)}
          aria-label="New field report"
          className="grid size-12 place-items-center rounded-2xl text-[#8A94A6] transition hover:bg-[#2C3344] hover:text-white"
        >
          <Icon kind="camera" className="size-5" />
        </button>
        <a
          href="#discover"
          onClick={() => setActiveNav("discover")}
          aria-label="Field guide"
          className={`grid size-12 place-items-center rounded-2xl transition ${
            activeNav === "discover" ? "bg-[#2C3344] text-white" : "text-[#8A94A6] hover:text-white"
          }`}
        >
          <Icon kind="grid" className="size-5" />
        </a>
        <a
          href="#scanner"
          onClick={() => setActiveNav("scanner")}
          aria-label="Specimen view"
          className={`grid size-12 place-items-center rounded-2xl transition ${
            activeNav === "scanner" ? "bg-[#2C3344] text-white" : "text-[#8A94A6] hover:text-white"
          }`}
        >
          <Icon kind="scan" className="size-5" />
        </a>
      </nav>

      {/* Dark Native Modal Dialog */}
      <dialog
        ref={dialogRef}
        aria-labelledby="v2-report-title"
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
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-[30px] border border-white/12 bg-[#181C26] p-5 text-[#F2F4F8] shadow-[0_25px_100px_rgba(0,0,0,0.7)] sm:p-6"
      >
        <div className="mb-5 flex items-start justify-between gap-3">
          <div>
            <p className="m-0 text-[10px] font-bold tracking-[0.14em] text-[#C79EFF]">FIELD REPORT</p>
            <h1 id="v2-report-title" className="m-0 mt-1 text-2xl font-extrabold text-white">
              New observation
            </h1>
          </div>
          <button
            type="button"
            onClick={closeReport}
            aria-label="Close"
            className="grid size-11 place-items-center rounded-full bg-[#242A38] text-white transition hover:bg-[#31394C]"
          >
            <Icon kind="close" className="size-4" />
          </button>
        </div>

        <label className="relative flex min-h-40 cursor-pointer flex-col items-center justify-center gap-2 overflow-hidden rounded-[22px] border border-dashed border-white/20 bg-[#1F2430] text-[#D7DFEC]">
          {preview ? (
            <img src={preview} alt="Field photograph preview" className="absolute inset-0 size-full object-cover" />
          ) : (
            <>
              <span className="grid size-11 place-items-center rounded-full bg-[#2A3040] text-[#C79EFF] shadow-sm">
                <Icon kind="camera" className="size-5" />
              </span>
              <strong className="text-xs font-bold text-white">Add a field photograph</strong>
              <small className="text-[11px] text-[#8D97A8]">Choose or take a photo</small>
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

        <label htmlFor="v2-field-note" className="mb-2 mt-4 block text-xs font-bold text-white">
          Field note
        </label>
        <textarea
          id="v2-field-note"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          rows={3}
          placeholder="Location or field marks"
          className="w-full resize-none rounded-[18px] border border-white/10 bg-[#1F2430] p-3 text-sm text-white outline-none placeholder:text-[#7D8799] focus:border-[#C79EFF]"
        />

        <button
          type="button"
          onClick={() => setReportReady(Boolean(file))}
          className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#8A5CF6] text-sm font-extrabold text-white transition hover:bg-[#7A4AE6]"
        >
          <span>Prepare report preview</span>
          <Icon kind="arrow" className="size-4" />
        </button>

        {reportReady && (
          <p role="status" className="mt-3 rounded-2xl bg-[#1D3025] p-3 text-xs font-medium text-[#8AF0A8]">
            Preview ready · This prototype does not submit reports.
          </p>
        )}
      </dialog>
    </main>
  );
}

