"use client";

/**
 * The designer's room preview: pick a room folder, then try weather, time of
 * day and lamps on it. Problems with the files are listed so they can be
 * fixed before handing the room over.
 */

import { useEffect, useState } from "react";
import { RoomCanvas } from "./RoomCanvas";
import type { RoomEntry } from "./rooms";
import { loadStill, registerRooms, sceneOf } from "./stills";
import { useRoomStore } from "./store";
import { lampMark } from "./throw";

function Slider(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  fmt?: (v: number) => string;
}) {
  return (
    <label className="flex flex-col gap-0.5">
      <span className="flex justify-between">
        <span>{props.label}</span>
        <span className="font-mono opacity-70">{(props.fmt ?? ((v) => v.toFixed(2)))(props.value)}</span>
      </span>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
        className="accent-amber-400"
      />
    </label>
  );
}

const fmtHour = (v: number) => `${Math.floor(v)}:${String(Math.round((v % 1) * 60)).padStart(2, "0")}`;

/** Load an image's natural size, or null if it fails. */
function size(url: string): Promise<[number, number] | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve([img.naturalWidth, img.naturalHeight]);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export function RoomPreview({ rooms }: { rooms: RoomEntry[] }) {
  const [idx, setIdx] = useState(0);
  const [lampsOn, setLampsOn] = useState(true);
  const [sizeProblems, setSizeProblems] = useState<string[]>([]);
  const room = useRoomStore();
  const entry = rooms[idx];

  useEffect(() => {
    useRoomStore.getState().set({ hour: 21, rain: 0.5, grain: 0.3, vignette: 0.5 });
    return () => useRoomStore.getState().reset();
  }, []);

  useEffect(() => {
    const st = useRoomStore.getState();
    if (!entry?.manifest || !entry.urls.still) {
      st.setScene(null);
      return;
    }
    // Through the same registry as the home page, so window polygons become a mask.
    registerRooms([entry]);
    const a = loadStill(entry.id);
    st.setScene(sceneOf(a));
    // Check that every layer has the same pixel size.
    let alive = true;
    const urls = [entry.urls.still, entry.urls.view, entry.urls.mask].filter(Boolean) as string[];
    void Promise.all(urls.map(size)).then((sizes) => {
      if (!alive) return;
      const p: string[] = [];
      sizes.forEach((s, i) => s === null && p.push(`Couldn't load ${urls[i]}.`));
      const ok = sizes.filter(Boolean) as [number, number][];
      if (ok.length > 1 && ok.some(([w, h]) => w !== ok[0]![0] || h !== ok[0]![1])) {
        p.push(`Layers have different sizes (${ok.map(([w, h]) => `${w}×${h}`).join(", ")}); they must match exactly.`);
      }
      setSizeProblems(p);
    });
    return () => {
      alive = false;
    };
  }, [entry]);

  useEffect(() => {
    const st = useRoomStore.getState();
    // With the lamps, any cup the room marks steams.
    useRoomStore.setState({
      steam: lampsOn ? Object.fromEntries((entry?.manifest?.props ?? []).map((p) => [p.name, { x: p.x, y: p.y, level: 0.8 }])) : {},
    });
    for (const l of entry?.manifest?.lamps ?? []) st.setLamp(l.name, lampsOn ? { ...lampMark(l), level: 0.8 } : null);
    return () => {
      for (const l of entry?.manifest?.lamps ?? []) useRoomStore.getState().setLamp(l.name, null);
    };
  }, [entry, lampsOn]);

  const problems = [...(entry?.problems ?? []), ...sizeProblems];
  const vibe = entry?.manifest?.vibe;

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#120e0b] text-stone-100">
      <RoomCanvas />
      <div className="absolute left-4 top-4 z-10 flex max-h-[92vh] w-[300px] flex-col gap-3 overflow-y-auto rounded-xl bg-black/60 p-3 text-xs backdrop-blur">
        <span className="font-semibold uppercase tracking-widest text-amber-300/90">Cozytopia · room preview</span>
        {rooms.length === 0 ? (
          <p className="text-amber-100/80">
            No rooms yet. Add a folder to <code>public/rooms/</code> with a <code>room.json</code>, then refresh.
          </p>
        ) : (
          <div className="flex flex-col gap-1">
            {rooms.map((r, i) => (
              <button
                key={r.id}
                onClick={() => setIdx(i)}
                className={`rounded-md px-2 py-1 text-left ${i === idx ? "bg-amber-300 text-stone-900" : "border border-white/20"}`}
              >
                {r.manifest?.name ?? r.id}
                {r.problems.length ? " ⚠" : ""}
              </button>
            ))}
          </div>
        )}
        {entry?.manifest ? (
          <p className="opacity-70">
            {entry.manifest.place ? `${entry.manifest.place} · ` : ""}
            {entry.manifest.vantage ?? "vantage not set"} · {entry.urls.view ? "two layers" : "image + mask"}
          </p>
        ) : null}
        {problems.length ? (
          <ul className="flex list-disc flex-col gap-1 rounded-md bg-rose-950/60 p-2 pl-5 text-rose-100">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        ) : entry ? (
          <p className="text-emerald-300">✓ Files look good</p>
        ) : null}
        <Slider label="Time of day" value={room.hour} min={0} max={24} step={0.25} onChange={(v) => room.set({ hour: v })} fmt={fmtHour} />
        <Slider label="Rain" value={room.rain} min={0} max={1} step={0.01} onChange={(v) => room.set({ rain: v })} />
        <Slider label="Snow" value={room.snow} min={0} max={1} step={0.01} onChange={(v) => room.set({ snow: v })} />
        <Slider label="Cloud" value={room.cloud} min={0} max={1} step={0.01} onChange={(v) => room.set({ cloud: v })} />
        <Slider label="Wind" value={room.wind} min={-1} max={1} step={0.01} onChange={(v) => room.set({ wind: v })} />
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={lampsOn} onChange={(e) => setLampsOn(e.target.checked)} className="accent-amber-400" />
          Lamps on ({entry?.manifest?.lamps?.length ?? 0} marked){entry?.manifest?.props?.length ? ", cup steaming" : ""}
        </label>
        {vibe ? (
          <div className="flex flex-col gap-1 rounded-md border border-white/15 p-2">
            <span className="font-semibold">Vibe card: {vibe.name}</span>
            <span className="opacity-80">{vibe.words.join(" · ")}</span>
            <span className="opacity-80">♪ {vibe.music}</span>
            <span className="flex gap-1">
              {vibe.colors.map((c) => (
                <span key={c} title={c} className="h-4 w-6 rounded-sm border border-white/20" style={{ background: c }} />
              ))}
            </span>
          </div>
        ) : null}
      </div>
    </main>
  );
}
