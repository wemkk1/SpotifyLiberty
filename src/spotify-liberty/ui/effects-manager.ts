import type { AppearanceSettings, SnowSettings } from "../../liberty-db/types";

interface Snowflake {
  x: number;
  y: number;
  r: number;
  vy: number;
  vx: number;
  alpha: number;
  phase: number;
}

const CANVAS_ID = "spotify-liberty-snow-canvas";

/**
 * Lightweight optional snow canvas overlay:
 * - Strictly pointer-events: none (never blocks clicks or scrolling)
 * - Zero DOM nodes and zero RAF frames when disabled (default: OFF)
 * - Automatically pauses on document.hidden (visibilitychange)
 * - Respects prefers-reduced-motion and disableAllEffects
 */
export class EffectsManager {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private flakes: Snowflake[] = [];
  private rafId: number | null = null;
  private lastTs = 0;
  private currentSnow: SnowSettings | null = null;
  private active = false;
  private lastAppearance: AppearanceSettings | null = null;
  private motionQuery =
    typeof window !== "undefined" ? window.matchMedia?.("(prefers-reduced-motion: reduce)") : undefined;
  private onMotionChange = () => {
    if (this.lastAppearance) this.apply(this.lastAppearance);
  };

  private onResize = () => this.resizeCanvas();
  private onVisibility = () => this.handleVisibility();

  constructor() {
    if (typeof window !== "undefined") {
      window.addEventListener("resize", this.onResize, { passive: true });
      document.addEventListener("visibilitychange", this.onVisibility);
      this.motionQuery?.addEventListener("change", this.onMotionChange);
    }
  }

  isSnowRunning(): boolean {
    return this.active && this.rafId !== null;
  }

  apply(appearance: AppearanceSettings): void {
    this.lastAppearance = appearance;
    const reducedMotion = this.motionQuery?.matches === true;

    const shouldRun =
      appearance.snow.enabled && !appearance.disableAllEffects && !reducedMotion;

    if (!shouldRun) {
      this.stopSnow();
      return;
    }

    this.currentSnow = { ...appearance.snow };
    this.startSnow();
  }

  private startSnow(): void {
    if (!this.currentSnow || typeof document === "undefined") return;
    if (!this.canvas) {
      const c = document.createElement("canvas");
      c.id = CANVAS_ID;
      c.setAttribute("aria-hidden", "true");
      c.style.cssText =
        "position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:9000;";
      document.body.appendChild(c);
      this.canvas = c;
      this.ctx = c.getContext("2d");
      this.resizeCanvas();
    }

    this.syncFlakeCount();
    this.active = true;
    if (!document.hidden && this.rafId === null) {
      this.lastTs = performance.now();
      this.rafId = requestAnimationFrame((ts) => this.tick(ts));
    }
  }

  private stopSnow(): void {
    this.active = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.canvas?.remove();
    this.canvas = null;
    this.ctx = null;
    this.flakes = [];
  }

  private handleVisibility(): void {
    if (!this.active) return;
    if (document.hidden) {
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    } else if (this.rafId === null) {
      this.lastTs = performance.now();
      this.rafId = requestAnimationFrame((ts) => this.tick(ts));
    }
  }

  private resizeCanvas(): void {
    if (!this.canvas) return;
    // Crisp flakes on HiDPI; capped at 2x to keep the fill cost bounded.
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(window.innerWidth * dpr);
    this.canvas.height = Math.round(window.innerHeight * dpr);
    this.ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private syncFlakeCount(): void {
    if (!this.currentSnow || !this.canvas) return;
    const target = Math.max(5, Math.min(180, Math.round(this.currentSnow.intensity)));
    const w = window.innerWidth || 1280;
    const h = window.innerHeight || 720;

    while (this.flakes.length < target) {
      this.flakes.push(this.createFlake(w, Math.random() * h));
    }
    if (this.flakes.length > target) {
      this.flakes.length = target;
    }
  }

  private createFlake(w: number, y: number): Snowflake {
    const baseSize = this.currentSnow?.size ?? 3;
    const baseSpeed = this.currentSnow?.speed ?? 1;
    const r = Math.max(1, baseSize * (0.55 + Math.random() * 0.9));
    return {
      x: Math.random() * w,
      y,
      r,
      vy: (26 + Math.random() * 44) * baseSpeed,
      vx: (Math.random() - 0.5) * 18 * baseSpeed,
      alpha: 0.4 + Math.random() * 0.6,
      phase: Math.random() * Math.PI * 2,
    };
  }

  private tick(now: number): void {
    if (!this.active || !this.ctx || !this.canvas || !this.currentSnow) {
      this.rafId = null;
      return;
    }

    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTs) / 1000));
    this.lastTs = now;

    const w = window.innerWidth;
    const h = window.innerHeight;
    const globalOpacity = Math.max(0.05, Math.min(1, this.currentSnow.opacity));
    const speedMul = this.currentSnow.speed;

    this.ctx.clearRect(0, 0, w, h);
    this.ctx.fillStyle = this.ctx.strokeStyle = "#ffffff";
    this.ctx.lineWidth = 1.2;
    this.ctx.lineCap = "round";

    for (const f of this.flakes) {
      f.phase += dt * 1.4;
      f.y += f.vy * dt * (speedMul > 0 ? 1 : 0.1);
      f.x += (f.vx + Math.sin(f.phase) * 14) * dt;

      if (f.y - f.r > h) {
        f.y = -f.r;
        f.x = Math.random() * w;
      } else if (f.x < -f.r) {
        f.x = w + f.r;
      } else if (f.x > w + f.r) {
        f.x = -f.r;
      }

      this.ctx.globalAlpha = f.alpha * globalOpacity;
      this.ctx.beginPath();
      if (f.r < 2.6) {
        this.ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        this.ctx.fill();
        continue;
      }
      // Larger flakes are six-armed and turn slowly as they drift.
      for (let arm = 0; arm < 3; arm++) {
        const angle = f.phase * 0.25 + (arm * Math.PI) / 3;
        const dx = Math.cos(angle) * f.r * 1.5;
        const dy = Math.sin(angle) * f.r * 1.5;
        this.ctx.moveTo(f.x - dx, f.y - dy);
        this.ctx.lineTo(f.x + dx, f.y + dy);
      }
      this.ctx.stroke();
    }

    this.rafId = requestAnimationFrame((ts) => this.tick(ts));
  }

  destroy(): void {
    this.stopSnow();
    if (typeof window !== "undefined") {
      window.removeEventListener("resize", this.onResize);
      document.removeEventListener("visibilitychange", this.onVisibility);
      this.motionQuery?.removeEventListener("change", this.onMotionChange);
    }
  }
}
