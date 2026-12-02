import { useCallback, useEffect, useRef, useState } from 'react';
import './GenerativeIntro.css';

export const INTRO_SESSION_KEY = 'uj_portfolio_intro_seen';

type ThemeMode = 'light' | 'dark';
type IntroStage = 'emerging' | 'network' | 'identity' | 'exiting' | 'skipping';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  baseSpeed: number;
  angle: number;
  freq: number;
  phase: number;
  radius: number;
  baseAlpha: number;
  birthTime: number;
  birthDuration: number;
  currAlpha: number;
}

interface ThemePalette {
  bgColor: string;
  inkHex: string;
  lineBuckets: string[];
}

export interface GenerativeIntroProps {
  onReveal?: () => void;
  onComplete?: () => void;
  sessionKey?: string;
}

const TWO_PI = Math.PI * 2;
const ALPHA_BUCKET_COUNT = 12;

// Sequence timing (seconds) — total ~4.55s
const T_NETWORK_START = 0.65;
const T_NETWORK_FULL = 1.6;
const T_IDENTITY_START = 2.15;
const T_DAMP_END = 3.35;
const T_PHASE4_START = 3.55;
const T_TOTAL_END = 4.6;
const SKIP_FADE_MS = 420;

function createLineBuckets(r: number, g: number, b: number, maxAlpha: number): string[] {
  const buckets: string[] = [];
  for (let i = 0; i < ALPHA_BUCKET_COUNT; i++) {
    const t = (i + 1) / ALPHA_BUCKET_COUNT;
    const alpha = (0.018 + t * (maxAlpha - 0.018)).toFixed(3);
    buckets.push(`rgba(${r}, ${g}, ${b}, ${alpha})`);
  }
  return buckets;
}

const PALETTES: Record<ThemeMode, ThemePalette> = {
  light: {
    bgColor: '#F3F2EF',
    inkHex: '#141413',
    lineBuckets: createLineBuckets(20, 20, 19, 0.24),
  },
  dark: {
    bgColor: '#000000',
    inkHex: '#F4F3EF',
    lineBuckets: createLineBuckets(244, 243, 239, 0.26),
  },
};

function readActiveTheme(): ThemeMode {
  if (typeof document !== 'undefined') {
    const attr = document.documentElement.getAttribute('data-theme');
    if (attr === 'dark' || attr === 'light') return attr;
  }
  try {
    const saved = window.localStorage.getItem('theme');
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // Storage may be unavailable in restricted contexts
  }
  return 'light';
}

function markIntroSeen(sessionKey: string): void {
  try {
    window.sessionStorage.setItem(sessionKey, '1');
  } catch {
    // Ignore sessionStorage failures
  }
}

export function shouldPlayIntro(sessionKey: string = INTRO_SESSION_KEY): boolean {
  if (typeof window === 'undefined') return false;

  try {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return false;
    }
  } catch {
    // Ignore matchMedia errors
  }

  try {
    if (window.sessionStorage.getItem(sessionKey) === '1') {
      return false;
    }
  } catch {
    // Ignore storage errors
  }

  return true;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function easeOutCubic(t: number): number {
  const u = 1 - clamp01(t);
  return 1 - u * u * u;
}

function computeParticleCount(width: number, height: number): number {
  const area = width * height;
  const count = Math.round(area / 17500);
  return Math.max(32, Math.min(88, count));
}

function populateParticles(target: Particle[], width: number, height: number): void {
  const count = computeParticleCount(width, height);
  target.length = 0;

  // Stratified grid with organic jitter for even initial spatial balance
  const cols = Math.max(4, Math.round(Math.sqrt((count * width) / Math.max(1, height))));
  const rows = Math.max(4, Math.ceil(count / cols));
  const cellW = width / cols;
  const cellH = height / rows;

  for (let i = 0; i < count; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols) % rows;
    const jitterX = (Math.random() * 0.8 + 0.1) * cellW;
    const jitterY = (Math.random() * 0.8 + 0.1) * cellH;

    const angle = Math.random() * TWO_PI;
    const baseSpeed = 14 + Math.random() * 18;
    const isAnchor = i % 8 === 0;

    target.push({
      x: col * cellW + jitterX,
      y: row * cellH + jitterY,
      vx: Math.cos(angle) * baseSpeed,
      vy: Math.sin(angle) * baseSpeed,
      baseSpeed,
      angle,
      freq: 0.45 + Math.random() * 0.55,
      phase: Math.random() * TWO_PI,
      radius: isAnchor ? 2.1 + Math.random() * 0.55 : 1.15 + Math.random() * 0.8,
      baseAlpha: isAnchor ? 0.55 + Math.random() * 0.2 : 0.34 + Math.random() * 0.32,
      birthTime: 0.04 + Math.random() * 0.82,
      birthDuration: 0.52 + Math.random() * 0.22,
      currAlpha: 0,
    });
  }
}

const GenerativeIntro = ({
  onReveal,
  onComplete,
  sessionKey = INTRO_SESSION_KEY,
}: GenerativeIntroProps) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [theme, setTheme] = useState<ThemeMode>(readActiveTheme);
  const [stage, setStage] = useState<IntroStage>('emerging');
  const [showSkip, setShowSkip] = useState(false);

  const themeRef = useRef<ThemeMode>(theme);
  const stageRef = useRef<IntroStage>('emerging');
  const revealedRef = useRef(false);
  const completedRef = useRef(false);
  const skippingRef = useRef(false);
  const skipStartRef = useRef(0);
  const onRevealRef = useRef(onReveal);
  const onCompleteRef = useRef(onComplete);
  const skipTimerRef = useRef<number | null>(null);

  onRevealRef.current = onReveal;
  onCompleteRef.current = onComplete;

  const triggerReveal = useCallback(() => {
    if (!revealedRef.current) {
      revealedRef.current = true;
      onRevealRef.current?.();
    }
  }, []);

  const triggerComplete = useCallback(() => {
    if (!completedRef.current) {
      completedRef.current = true;
      markIntroSeen(sessionKey);
      onCompleteRef.current?.();
    }
  }, [sessionKey]);

  const handleSkip = useCallback(() => {
    if (skippingRef.current || completedRef.current) return;
    skippingRef.current = true;
    skipStartRef.current = performance.now();
    stageRef.current = 'skipping';
    setStage('skipping');
    setShowSkip(false);
    triggerReveal();

    if (skipTimerRef.current !== null) {
      window.clearTimeout(skipTimerRef.current);
    }
    skipTimerRef.current = window.setTimeout(() => {
      triggerComplete();
    }, SKIP_FADE_MS);
  }, [triggerReveal, triggerComplete]);

  // Keep palette synchronized with the portfolio's existing data-theme attribute
  useEffect(() => {
    const syncTheme = () => {
      const next = readActiveTheme();
      themeRef.current = next;
      setTheme(next);
    };

    syncTheme();

    const observer = new MutationObserver(syncTheme);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });

    window.addEventListener('storage', syncTheme);
    return () => {
      observer.disconnect();
      window.removeEventListener('storage', syncTheme);
    };
  }, []);

  // Main Canvas 2D generative animation loop
  useEffect(() => {
    const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (reducedMotionQuery.matches) {
      triggerReveal();
      triggerComplete();
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) {
      triggerReveal();
      triggerComplete();
      return;
    }

    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d', { alpha: true });
    } catch {
      ctx = null;
    }

    if (!ctx) {
      triggerReveal();
      triggerComplete();
      return;
    }

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    let maxDist = Math.max(105, Math.min(165, Math.min(width, height) * 0.19));
    let maxDistSq = maxDist * maxDist;

    const particles: Particle[] = [];
    populateParticles(particles, width, height);

    const resizeCanvas = () => {
      const prevW = width || 1;
      const prevH = height || 1;
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);

      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);

      maxDist = Math.max(105, Math.min(165, Math.min(width, height) * 0.19));
      maxDistSq = maxDist * maxDist;

      const scaleX = width / prevW;
      const scaleY = height / prevH;
      for (let i = 0; i < particles.length; i++) {
        particles[i].x *= scaleX;
        particles[i].y *= scaleY;
      }
    };

    resizeCanvas();

    // Pointer interaction state (mutated in place; no loop allocations)
    let pointerActive = false;
    let pointerX = width * 0.5;
    let pointerY = height * 0.5;
    let smoothPtrX = pointerX;
    let smoothPtrY = pointerY;
    const cursorRadius = 132;
    const cursorRadiusSq = cursorRadius * cursorRadius;

    const onMouseMove = (e: MouseEvent) => {
      if (!pointerActive) {
        smoothPtrX = e.clientX;
        smoothPtrY = e.clientY;
      }
      pointerX = e.clientX;
      pointerY = e.clientY;
      pointerActive = true;
    };

    const onMouseLeave = () => {
      pointerActive = false;
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length > 0) {
        const touch = e.touches[0];
        smoothPtrX = touch.clientX;
        smoothPtrY = touch.clientY;
        pointerX = touch.clientX;
        pointerY = touch.clientY;
        pointerActive = true;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length > 0) {
        const touch = e.touches[0];
        pointerX = touch.clientX;
        pointerY = touch.clientY;
        pointerActive = true;
      }
    };

    const onTouchEnd = () => {
      pointerActive = false;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleSkip();
      }
    };

    const onReducedMotionChange = (e: MediaQueryListEvent) => {
      if (e.matches) {
        triggerReveal();
        triggerComplete();
      }
    };

    let rafId = 0;
    let startTime = performance.now();
    let lastFrameTime = startTime;
    let pausedAt: number | null = null;
    let skipShown = false;

    const tick = (now: number) => {
      if (completedRef.current) return;

      const rawDt = (now - lastFrameTime) * 0.001;
      const dt = rawDt > 0.05 ? 0.05 : rawDt < 0 ? 0 : rawDt;
      lastFrameTime = now;

      const elapsed = (now - startTime) * 0.001;

      if (!skipShown && elapsed >= 0.1 && !skippingRef.current) {
        skipShown = true;
        setShowSkip(true);
      }

      // Stage transitions (update React state only on boundary crossings)
      if (!skippingRef.current) {
        if (elapsed >= T_PHASE4_START && stageRef.current !== 'exiting') {
          stageRef.current = 'exiting';
          setStage('exiting');
          setShowSkip(false);
          triggerReveal();
        } else if (elapsed >= T_IDENTITY_START && elapsed < T_PHASE4_START && stageRef.current !== 'identity') {
          stageRef.current = 'identity';
          setStage('identity');
        } else if (elapsed >= T_NETWORK_START && elapsed < T_IDENTITY_START && stageRef.current !== 'network') {
          stageRef.current = 'network';
          setStage('network');
        }
      }

      if (!skippingRef.current && elapsed >= T_TOTAL_END) {
        triggerReveal();
        triggerComplete();
        return;
      }

      // Compute phase curves
      const networkFactor = smoothstep(T_NETWORK_START, T_NETWORK_FULL, elapsed);
      const speedScale = 1 - 0.84 * smoothstep(T_IDENTITY_START, T_DAMP_END, elapsed);

      let masterAlpha = 1;
      if (skippingRef.current) {
        const skipElapsed = (now - skipStartRef.current) / SKIP_FADE_MS;
        masterAlpha = 1 - smoothstep(0, 1, skipElapsed);
      } else if (elapsed >= T_PHASE4_START) {
        masterAlpha = 1 - smoothstep(T_PHASE4_START, T_TOTAL_END - 0.1, elapsed);
      }

      if (pointerActive) {
        const ptrLerp = 1 - Math.exp(-12 * dt);
        smoothPtrX += (pointerX - smoothPtrX) * ptrLerp;
        smoothPtrY += (pointerY - smoothPtrY) * ptrLerp;
      }

      const margin = 24;
      const count = particles.length;
      const exitDrift = elapsed >= T_PHASE4_START ? (elapsed - T_PHASE4_START) * 14 : 0;
      const centerX = width * 0.5;
      const centerY = height * 0.5;

      // Update particles in place
      for (let i = 0; i < count; i++) {
        const p = particles[i];

        // Phase 1 staggered emergence
        const life = (elapsed - p.birthTime) / p.birthDuration;
        p.currAlpha = p.baseAlpha * easeOutCubic(life);

        // Organic harmonic steering
        p.angle += Math.sin(elapsed * p.freq + p.phase) * 0.34 * dt;
        const targetSpeed = p.baseSpeed * speedScale;
        const targetVx = Math.cos(p.angle) * targetSpeed;
        const targetVy = Math.sin(p.angle) * targetSpeed;

        const relax = 1 - Math.exp(-3.2 * dt);
        p.vx += (targetVx - p.vx) * relax;
        p.vy += (targetVy - p.vy) * relax;

        // Subtle cursor deflection
        if (pointerActive && !skippingRef.current && masterAlpha > 0.05) {
          const dx = p.x - smoothPtrX;
          const dy = p.y - smoothPtrY;
          const distSq = dx * dx + dy * dy;
          if (distSq > 0.25 && distSq < cursorRadiusSq) {
            const dist = Math.sqrt(distSq);
            const strength = 1 - dist / cursorRadius;
            const nx = dx / dist;
            const ny = dy / dist;
            p.vx += (nx * 54 - ny * 14) * strength * strength * dt;
            p.vy += (ny * 54 + nx * 14) * strength * strength * dt;
          }
        }

        // Gentle radial drift during Phase 4 fade-out
        if (exitDrift > 0) {
          const ox = p.x - centerX;
          const oy = p.y - centerY;
          const oDist = Math.sqrt(ox * ox + oy * oy) || 1;
          p.x += (ox / oDist) * exitDrift * dt;
          p.y += (oy / oDist) * exitDrift * dt;
        }

        p.x += p.vx * dt;
        p.y += p.vy * dt;

        // Soft toroidal wrap
        if (p.x < -margin) p.x = width + margin;
        else if (p.x > width + margin) p.x = -margin;
        if (p.y < -margin) p.y = height + margin;
        else if (p.y > height + margin) p.y = -margin;
      }

      // Render frame
      const palette = PALETTES[themeRef.current];
      ctx!.clearRect(0, 0, width, height);

      // 1. Draw network hairlines
      if (networkFactor > 0.005 && masterAlpha > 0.005) {
        ctx!.globalAlpha = 1;
        ctx!.lineWidth = dpr >= 1.5 ? 0.65 : 0.75;
        let lastBucket = -1;
        const buckets = palette.lineBuckets;

        for (let i = 0; i < count; i++) {
          const a = particles[i];
          if (a.currAlpha <= 0.01) continue;

          for (let j = i + 1; j < count; j++) {
            const b = particles[j];
            if (b.currAlpha <= 0.01) continue;

            const dx = a.x - b.x;
            const dy = a.y - b.y;
            const distSq = dx * dx + dy * dy;

            if (distSq < maxDistSq) {
              const dist = Math.sqrt(distSq);
              const distRatio = 1 - dist / maxDist;
              const minParticleAlpha = a.currAlpha < b.currAlpha ? a.currAlpha : b.currAlpha;
              const edgeStrength = networkFactor * masterAlpha * minParticleAlpha * distRatio * distRatio;

              if (edgeStrength <= 0.008) continue;

              let bucket = Math.floor(edgeStrength * 30);
              if (bucket >= ALPHA_BUCKET_COUNT) bucket = ALPHA_BUCKET_COUNT - 1;
              if (bucket < 0) bucket = 0;

              if (bucket !== lastBucket) {
                ctx!.strokeStyle = buckets[bucket];
                lastBucket = bucket;
              }

              ctx!.beginPath();
              ctx!.moveTo(a.x, a.y);
              ctx!.lineTo(b.x, b.y);
              ctx!.stroke();
            }
          }
        }
      }

      // 2. Draw particles
      if (masterAlpha > 0.005) {
        ctx!.fillStyle = palette.inkHex;
        for (let i = 0; i < count; i++) {
          const p = particles[i];
          if (p.currAlpha <= 0.01) continue;

          let boost = 0;
          if (pointerActive && !skippingRef.current) {
            const dx = p.x - smoothPtrX;
            const dy = p.y - smoothPtrY;
            const distSq = dx * dx + dy * dy;
            if (distSq < cursorRadiusSq) {
              boost = 0.14 * (1 - Math.sqrt(distSq) / cursorRadius);
            }
          }

          ctx!.globalAlpha = clamp01((p.currAlpha + boost) * masterAlpha);
          ctx!.beginPath();
          ctx!.arc(p.x, p.y, p.radius, 0, TWO_PI);
          ctx!.fill();
        }
        ctx!.globalAlpha = 1;
      }

      rafId = window.requestAnimationFrame(tick);
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        window.cancelAnimationFrame(rafId);
        pausedAt = performance.now();
      } else if (!completedRef.current) {
        const now = performance.now();
        if (pausedAt !== null) {
          const pausedDuration = now - pausedAt;
          startTime += pausedDuration;
          if (skippingRef.current) {
            skipStartRef.current += pausedDuration;
          }
          pausedAt = null;
        }
        lastFrameTime = now;
        rafId = window.requestAnimationFrame(tick);
      }
    };

    window.addEventListener('resize', resizeCanvas, { passive: true });
    window.addEventListener('mousemove', onMouseMove, { passive: true });
    document.addEventListener('mouseleave', onMouseLeave);
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('visibilitychange', onVisibilityChange);
    reducedMotionQuery.addEventListener('change', onReducedMotionChange);

    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      if (skipTimerRef.current !== null) {
        window.clearTimeout(skipTimerRef.current);
      }
      window.removeEventListener('resize', resizeCanvas);
      window.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseleave', onMouseLeave);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      reducedMotionQuery.removeEventListener('change', onReducedMotionChange);
    };
  }, [handleSkip, triggerReveal, triggerComplete]);

  const isExiting = stage === 'exiting';
  const isSkipping = stage === 'skipping';
  const showIdentity = stage === 'identity';
  const fadeIdentity = isExiting || isSkipping;

  const containerClass = [
    'generative-intro',
    isExiting ? 'generative-intro--exiting' : '',
    isSkipping ? 'generative-intro--skipping' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const identityClass = [
    'generative-intro__identity',
    showIdentity ? 'generative-intro__identity--visible' : '',
    fadeIdentity ? 'generative-intro__identity--fading' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const palette = PALETTES[theme];

  return (
    <div
      className={containerClass}
      style={{ backgroundColor: palette.bgColor }}
      onWheel={(e) => e.stopPropagation()}
      aria-label="Introductory animation"
      aria-hidden={isExiting || isSkipping}
    >
      <canvas ref={canvasRef} className="generative-intro__canvas" aria-hidden="true" />

      <div className={identityClass} style={{ color: palette.inkHex }}>
        <p className="generative-intro__name">Utkarsh Jain</p>
      </div>

      <button
        type="button"
        onClick={handleSkip}
        className={`generative-intro__skip generative-intro__skip--${theme} ${
          showSkip && !isExiting && !isSkipping ? 'generative-intro__skip--visible' : ''
        }`}
        aria-label="Skip introductory animation"
        tabIndex={showSkip && !isExiting && !isSkipping ? 0 : -1}
      >
        <span>Skip intro</span>
        <span aria-hidden="true">→</span>
      </button>
    </div>
  );
};

export default GenerativeIntro;
