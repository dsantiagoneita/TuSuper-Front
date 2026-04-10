import {
  AfterViewInit,
  Component,
  ElementRef,
  NgZone,
  OnDestroy,
  ViewChild,
  inject
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReactiveFormsModule, FormBuilder, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';

import { MatCardModule } from '@angular/material/card';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { LoginInterface } from '../interfaces/login';
import { Auth } from '../services/auth';

/* ════════════════════════════════════════════════
   Tipos internos del sistema de partículas
   ════════════════════════════════════════════════ */

interface Dot {
  /** Posición actual */
  x: number;
  y: number;
  /** Velocidad de drift autónomo */
  vx: number;
  vy: number;
  /** Ángulo de la pastilla (rad) — se alinea con el vector de velocidad */
  angle: number;
  /** Dimensiones del segmento */
  w: number;  // ancho: 2–3px
  h: number;  // largo: 5–10px
  /** Color de la paleta verde */
  color: string;
  /** Opacidad base */
  opacity: number;
}

/**
 * Paleta Emerald Orbit — tokens extraídos del design system Stitch
 * Fuente: assets/1fc38e6085154bf489b2c83cff5015cf (TuSuper Autoservicio Login)
 *
 * Mapeo de tokens Material a colores hex:
 * primary          → #0d631b  | primary_container → #2e7d32
 * primary_fixed_dim→ #88d982  | primary_fixed     → #a3f69c
 * secondary        → #3c6842  | secondary_fixed   → #bdefbe
 * secondary_fixed_dim→ #a2d3a4| surface_tint      → #1b6d24
 * inverse_primary  → #88d982  | on_primary_container → #cbffc2
 */
const PALETTE: readonly string[] = [
  '#0d631b',  // primary — esmeralda autoridad
  '#2e7d32',  // primary_container — verde acción
  '#1b6d24',  // surface_tint
  '#3c6842',  // secondary — verde profundo
  '#43A047',  // verde Google-green
  '#66BB6A',  // verde claro
  '#88d982',  // primary_fixed_dim — verde luminoso
  '#a3f69c',  // primary_fixed — menta vibrante
  '#bdefbe',  // secondary_fixed — menta suave
  '#a2d3a4',  // secondary_fixed_dim
  '#00897B',  // teal (complemento fresco)
  '#cbffc2',  // on_primary_container — verde pálido
] as const;

/** Número de partículas activas — 420 para replicar la densidad visual de Antigravity */
const PARTICLE_COUNT = 420;

/** Radio de influencia del cursor (px) — 300px para mayor anticipación del campo */
const REPULSION_RADIUS = 300;

/** Fuerza máxima de repulsión por frame */
const REPULSION_FORCE = 3.2;

/**
 * Fricción 0.94 (vs 0.92 anterior): desaceleración más lenta y orgánica.
 * A 60fps: 0.94^60 ≈ 0.022 — velocidad residual ~10 frames después de salir del campo.
 */
const FRICTION = 0.94;

/** Drift autónomo más lento (0.35 vs 0.45) — más fiel al drift suave de Antigravity */
const MAX_DRIFT = 0.35;

@Component({
  selector: 'app-log-in',
  imports: [
    CommonModule,
    ReactiveFormsModule,
    RouterLink,
    MatCardModule,
    MatInputModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatCheckboxModule,
  ],
  templateUrl: './log-in.html',
  styleUrl: './log-in.scss',
})
export class LogIn implements AfterViewInit, OnDestroy {

  @ViewChild('sparkleCanvas') canvasRef!: ElementRef<HTMLCanvasElement>;

  private fb            = inject(FormBuilder);
  private authService   = inject(Auth);
  private zone          = inject(NgZone);

  hidePassword = true;

  loginForm = this.fb.group({
    email:    ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required, Validators.minLength(6)]],
  });

  /* ── Estado interno del renderer ── */
  private ctx!: CanvasRenderingContext2D;
  private animFrameId = 0;
  private dots: Dot[] = [];

  /** Posición del cursor en coordenadas del viewport */
  private mouseX = -9999;
  private mouseY = -9999;

  /* ── Referencias fijas para removeEventListener ── */
  private readonly onMouseMove = (e: MouseEvent) => {
    this.mouseX = e.clientX;
    this.mouseY = e.clientY;
  };
  private readonly onResize = () => this.handleResize();

  /* ════════════════════════════════════════════════
     Lifecycle
     ════════════════════════════════════════════════ */
  ngAfterViewInit(): void {
    const canvas = this.canvasRef.nativeElement;
    this.ctx = canvas.getContext('2d', { alpha: true })!;
    this.syncCanvasToViewport();
    this.spawnDots();

    window.addEventListener('resize', this.onResize);

    this.zone.runOutsideAngular(() => {
      window.addEventListener('mousemove', this.onMouseMove);
      this.renderLoop();
    });
  }

  ngOnDestroy(): void {
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('resize',    this.onResize);
    cancelAnimationFrame(this.animFrameId);
    this.dots = [];
  }

  /* ════════════════════════════════════════════════
     Inicialización
     ════════════════════════════════════════════════ */
  private syncCanvasToViewport(): void {
    const c = this.canvasRef.nativeElement;
    c.width  = window.innerWidth;
    c.height = window.innerHeight;
  }

  /**
   * Crea PARTICLE_COUNT puntos distribuidos uniformemente por el viewport.
   * Complejidad: O(PARTICLE_COUNT) — constante en tiempo de ejecución.
   */
  private spawnDots(): void {
    const W = window.innerWidth;
    const H = window.innerHeight;

    this.dots = Array.from({ length: PARTICLE_COUNT }, (): Dot => {
      const angle = Math.random() * Math.PI * 2;
      const speed = Math.random() * MAX_DRIFT + 0.05;
      return {
        x:       Math.random() * W,
        y:       Math.random() * H,
        vx:      Math.cos(angle) * speed,
        vy:      Math.sin(angle) * speed,
        angle:   angle,
        w:       Math.random() * 1.2 + 1.8,   // 1.8–3.0 px
        h:       Math.random() * 5  + 5.0,    // 5–10 px
        color:   PALETTE[Math.floor(Math.random() * PALETTE.length)],
        opacity: Math.random() * 0.45 + 0.25, // 0.25–0.70
      };
    });
  }

  private handleResize(): void {
    this.syncCanvasToViewport();
    // Re-clamp posiciones fuera del nuevo viewport
    const W = window.innerWidth;
    const H = window.innerHeight;
    for (const d of this.dots) {
      if (d.x > W) d.x = Math.random() * W;
      if (d.y > H) d.y = Math.random() * H;
    }
  }

  /* ════════════════════════════════════════════════
     Render loop principal — fuera del zone Angular
     Complejidad por frame: O(N) donde N = PARTICLE_COUNT = 380 (constante)
     ════════════════════════════════════════════════ */
  private renderLoop(): void {
    const ctx    = this.ctx;
    const canvas = this.canvasRef.nativeElement;
    const W = canvas.width;
    const H = canvas.height;

    ctx.clearRect(0, 0, W, H);

    const mx = this.mouseX;
    const my = this.mouseY;
    const R2 = REPULSION_RADIUS * REPULSION_RADIUS; // evitar sqrt en hot path

    for (const d of this.dots) {
      /* ── 1. Campo de repulsión del cursor ── */
      const dx = d.x - mx;
      const dy = d.y - my;
      const dist2 = dx * dx + dy * dy;

      if (dist2 < R2 && dist2 > 0) {
        const dist   = Math.sqrt(dist2);
        // Fuerza inversamente proporcional a la distancia (campo 1/r)
        const force  = (1 - dist / REPULSION_RADIUS) * REPULSION_FORCE;
        d.vx += (dx / dist) * force;
        d.vy += (dy / dist) * force;
      }

      /* ── 2. Amortiguación (fricción) + límite de velocidad ── */
      d.vx *= FRICTION;
      d.vy *= FRICTION;

      const speed = Math.sqrt(d.vx * d.vx + d.vy * d.vy);
      if (speed > REPULSION_FORCE * 1.5) {
        const scale = (REPULSION_FORCE * 1.5) / speed;
        d.vx *= scale;
        d.vy *= scale;
      }

      /* ── 3. Integración de posición ── */
      d.x += d.vx;
      d.y += d.vy;

      /* ── 4. Wrap circular en bordes ── */
      if (d.x < -10)  d.x = W + 10;
      if (d.x > W + 10) d.x = -10;
      if (d.y < -10)  d.y = H + 10;
      if (d.y > H + 10) d.y = -10;

      /* ── 5. El ángulo se orienta hacia el vector de velocidad para dar
              la sensación de "segmento moviéndose en su dirección" ── */
      if (speed > 0.05) {
        const targetAngle = Math.atan2(d.vy, d.vx);
        // Suavizado angular — evita giros bruscos
        let delta = targetAngle - d.angle;
        // Normalizar al rango [-π, π]
        while (delta >  Math.PI) delta -= Math.PI * 2;
        while (delta < -Math.PI) delta += Math.PI * 2;
        d.angle += delta * 0.12;
      }

      /* ── 6. Renderizado del segmento (pastilla rectangular rotada) ── */
      ctx.save();
      ctx.translate(d.x, d.y);
      ctx.rotate(d.angle + Math.PI / 2); // perpendicular al vector de mov.
      ctx.globalAlpha = d.opacity;
      ctx.fillStyle   = d.color;
      // Pastilla con border-radius simulado con arc
      this.drawPill(ctx, d.w, d.h);
      ctx.restore();
    }

    this.animFrameId = requestAnimationFrame(() => this.renderLoop());
  }

  /**
   * Dibuja una pastilla (rectángulo con extremos semicirculares) centrada en origin.
   * w = ancho, h = alto (h > w para segmento vertical before rotation)
   */
  private drawPill(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const r = w / 2;
    const halfH = h / 2;
    ctx.beginPath();
    ctx.moveTo(-r, -halfH + r);
    ctx.arcTo(-r, -halfH, 0, -halfH, r);
    ctx.arcTo( r, -halfH, r,  halfH, r);
    ctx.arcTo( r,  halfH, 0,  halfH, r);
    ctx.arcTo(-r,  halfH,-r, -halfH, r);
    ctx.closePath();
    ctx.fill();
  }

  /* ════════════════════════════════════════════════
     Form
     ════════════════════════════════════════════════ */
  onSubmit(): void {
    if (this.loginForm.valid) {
      const rawForm = this.loginForm.value as LoginInterface;
      this.authService.login(rawForm).subscribe({
        next:  (res) => { console.log('Usuario autenticado:', res); },
        error: (err) => { console.error('Error en login:', err.error?.message ?? err.message); },
      });
    }
  }
}
