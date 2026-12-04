"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";

type Props = {
  src: string;
  title: string;
  /** Peaks della waveform precalcolati a build time (valori 0..1). */
  peaks?: number[];
};

const BAR_COUNT = 68;

function formatTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const minutes = Math.floor(seconds / 60);
  const rest = Math.floor(seconds % 60);
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

/** Ricampiona i peaks precalcolati al numero di barre effettivamente disegnate. */
function resamplePeaks(source: number[], count: number): number[] {
  if (source.length === count) return source;
  const block = source.length / count;
  const result: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const start = Math.floor(i * block);
    const end = Math.max(start + 1, Math.floor((i + 1) * block));
    let peak = 0;
    for (let j = start; j < end && j < source.length; j += 1) {
      if (source[j] > peak) peak = source[j];
    }
    result.push(peak);
  }
  return result;
}

export function ArticleAudioPlayer({ src, title, peaks: precomputed }: Props) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const peaksRequested = useRef(false);

  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [peaks, setPeaks] = useState<number[] | null>(() =>
    precomputed && precomputed.length ? resamplePeaks(precomputed, BAR_COUNT) : null,
  );

  // Estrae i "peaks" della forma d'onda decodificando l'MP3 nel browser, senza
  // download bloccante: parte dopo il render (requestIdleCallback) per non
  // competere con LCP. Viene saltato quando i peaks sono già nel manifest.
  const loadPeaks = useCallback(() => {
    if (precomputed && precomputed.length) return;
    if (peaksRequested.current) return;
    peaksRequested.current = true;

    const run = async () => {
      try {
        const context = new OfflineAudioContext(1, 1, 44100);
        const response = await fetch(src);
        const buffer = await response.arrayBuffer();
        const audio = await context.decodeAudioData(buffer);
        const data = audio.getChannelData(0);
        const block = Math.max(1, Math.floor(data.length / BAR_COUNT));
        const peaks: number[] = [];
        for (let i = 0; i < BAR_COUNT; i += 1) {
          let peak = 0;
          const start = i * block;
          for (let j = 0; j < block; j += 1) {
            const value = Math.abs(data[start + j] ?? 0);
            if (value > peak) peak = value;
          }
          peaks.push(peak);
        }
        const max = Math.max(...peaks, 0.0001);
        setPeaks(peaks.map((peak) => peak / max));
        setDuration((prev) => prev || audio.duration);
      } catch {
        // In caso di errore restano le barre segnaposto: il player funziona comunque.
      }
    };

    const idle = window.requestIdleCallback;
    if (typeof idle === "function") {
      idle(() => void run(), { timeout: 2000 });
    } else {
      window.setTimeout(() => void run(), 300);
    }
  }, [src, precomputed]);

  useEffect(() => {
    loadPeaks();
  }, [loadPeaks]);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width === 0 || height === 0) return;

    if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
      canvas.width = width * dpr;
      canvas.height = height * dpr;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const styles = getComputedStyle(canvas);
    const played = styles.getPropertyValue("--accent").trim() || "#941f5a";
    const rest = styles.getPropertyValue("--line").trim() || "#e4d7c8";
    const progress = duration > 0 ? current / duration : 0;
    const gap = 2;
    const barWidth = Math.max(1, (width - gap * (BAR_COUNT - 1)) / BAR_COUNT);
    const middle = height / 2;

    for (let i = 0; i < BAR_COUNT; i += 1) {
      const amplitude = peaks ? peaks[i] : 0.32;
      const barHeight = Math.max(2, amplitude * (height - 4));
      const x = i * (barWidth + gap);
      ctx.fillStyle = i / BAR_COUNT < progress ? played : rest;
      ctx.fillRect(x, middle - barHeight / 2, barWidth, barHeight);
    }
  }, [current, duration, peaks]);

  useEffect(() => {
    draw();
  }, [draw]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(() => draw());
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [draw]);

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => {
      const audio = audioRef.current;
      if (audio) setCurrent(audio.currentTime);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const toggle = async () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      try {
        await audio.play();
      } catch {
        // Riproduzione bloccata dal browser o interrotta.
      }
    } else {
      audio.pause();
    }
  };

  const seekTo = (ratio: number) => {
    const audio = audioRef.current;
    if (!audio || duration <= 0) return;
    const clamped = Math.min(1, Math.max(0, ratio));
    audio.currentTime = clamped * duration;
    setCurrent(audio.currentTime);
  };

  const handlePointerSeek = (event: React.MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    seekTo((event.clientX - rect.left) / rect.width);
  };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      seekTo(duration > 0 ? (current + 10) / duration : 0);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      seekTo(duration > 0 ? (current - 10) / duration : 0);
    }
  };

  const percent = duration > 0 ? Math.round((current / duration) * 100) : 0;

  return (
    <div className="rounded-2xl border border-line bg-card/70 p-4 sm:p-5">
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrent(0);
        }}
        onLoadedMetadata={(event) => setDuration(event.currentTarget.duration)}
      />

      <div className="flex items-center gap-4">
        <button
          type="button"
          onClick={toggle}
          aria-label={playing ? `Metti in pausa: ${title}` : `Ascolta: ${title}`}
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-accent text-white transition hover:brightness-110 active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
        >
          {playing ? (
            <Pause className="size-5" aria-hidden="true" />
          ) : (
            <Play className="size-5 translate-x-0.5" aria-hidden="true" />
          )}
        </button>

        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-muted">
            Ascolta l&rsquo;articolo
          </p>

          <div
            role="slider"
            tabIndex={0}
            aria-label="Avanzamento audio"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            onClick={handlePointerSeek}
            onKeyDown={handleKeyDown}
            className="mt-1.5 cursor-pointer rounded-md outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
          >
            <canvas ref={canvasRef} className="h-9 w-full" aria-hidden="true" />
          </div>

          <div className="mt-1 flex items-center justify-between text-[11px] tabular-nums text-muted">
            <span>{formatTime(current)}</span>
            <span>{formatTime(duration)}</span>
          </div>
        </div>
      </div>

      <p className="mt-3 text-[10px] uppercase tracking-[0.14em] text-muted/80">
        Voce generata con ElevenLabs
      </p>
    </div>
  );
}
