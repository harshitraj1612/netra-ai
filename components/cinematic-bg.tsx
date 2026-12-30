'use client';

import { useEffect, useRef } from 'react';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  mass: number;
  color: [number, number, number];
  alpha: number;
  phase: number;
  isBeacon: boolean;
}

interface PulseRing {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  speed: number;
  color: [number, number, number];
  alpha: number;
  pushForce: number;
}

const PALETTE: [number, number, number][] = [
  [45, 212, 191],  // electric teal (#2dd4bf)
  [56, 189, 248],  // cyber cyan (#38bdf8)
  [99, 102, 241],  // deep indigo (#6366f1)
  [34, 211, 238],  // ice cyan (#22d3ee)
];
const AMBER: [number, number, number] = [245, 158, 11]; // hazard beacon (#f59e0b)

export default function CinematicBackground() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    let rafId = 0;
    let frame = 0;
    let lastTime = performance.now();

    const pointer = { x: -9999, y: -9999, active: false, vx: 0, vy: 0 };
    const rings: PulseRing[] = [];
    let particles: Particle[] = [];

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const targetCount = Math.min(72, Math.max(32, Math.floor((width * height) / 22000)));
      if (particles.length === 0) {
        particles = Array.from({ length: targetCount }, (_, i) => spawnParticle(i));
      } else if (particles.length < targetCount) {
        while (particles.length < targetCount) {
          particles.push(spawnParticle(particles.length));
        }
      } else if (particles.length > targetCount) {
        particles.length = targetCount;
      }
    };

    const spawnParticle = (index: number): Particle => {
      const isBeacon = index % 11 === 0;
      const color = isBeacon ? AMBER : PALETTE[index % PALETTE.length];
      const mass = isBeacon ? 2.1 : 0.8 + Math.random() * 1.1;
      const angle = Math.random() * Math.PI * 2;
      const speed = (0.14 + Math.random() * 0.28) / Math.sqrt(mass);
      return {
        x: Math.random() * width,
        y: Math.random() * height,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: isBeacon ? 2.2 : 1.0 + Math.random() * 1.4,
        mass,
        color,
        alpha: isBeacon ? 0.85 : 0.35 + Math.random() * 0.4,
        phase: Math.random() * Math.PI * 2,
        isBeacon,
      };
    };

    const emitRing = (x: number, y: number, color: [number, number, number], maxRadius: number, pushForce: number) => {
      if (rings.length > 6) rings.shift();
      rings.push({
        x,
        y,
        radius: 6,
        maxRadius,
        speed: pushForce > 0 ? 3.8 : 1.15,
        color,
        alpha: pushForce > 0 ? 0.42 : 0.22,
        pushForce,
      });
    };

    const onPointerMove = (e: PointerEvent) => {
      pointer.vx = (e.clientX - pointer.x) * 0.2;
      pointer.vy = (e.clientY - pointer.y) * 0.2;
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.active = true;
    };

    const onPointerLeave = () => {
      pointer.active = false;
    };

    const onPointerDown = (e: PointerEvent) => {
      if (prefersReduced) return;
      emitRing(e.clientX, e.clientY, [45, 212, 191], Math.min(width, height) * 0.34, 2.2);
    };

    const drawPerspectiveGrid = (time: number) => {
      const horizonY = height * 0.42;
      const vanishX = width * 0.5 + (pointer.active ? (pointer.x - width * 0.5) * 0.035 : Math.sin(time * 0.00018) * 28);

      ctx.save();
      ctx.lineWidth = 1;

      // Vertical receding telemetry rays
      const rayCount = 16;
      for (let i = -rayCount / 2; i <= rayCount / 2; i++) {
        const spread = i / (rayCount / 2);
        const bottomX = vanishX + spread * width * 0.92;
        const grad = ctx.createLinearGradient(vanishX, horizonY, bottomX, height);
        grad.addColorStop(0, 'rgba(45, 212, 191, 0)');
        grad.addColorStop(0.35, 'rgba(56, 189, 248, 0.032)');
        grad.addColorStop(1, 'rgba(45, 212, 191, 0.085)');
        ctx.strokeStyle = grad;
        ctx.beginPath();
        ctx.moveTo(vanishX, horizonY);
        ctx.lineTo(bottomX, height);
        ctx.stroke();
      }

      // Horizontal perspective scan lines drifting toward viewer
      const lineCount = 10;
      const scroll = (time * 0.000085) % 1;
      for (let i = 0; i < lineCount; i++) {
        const t = ((i + scroll) / lineCount);
        const depth = t * t; // quadratic perspective spacing
        const y = horizonY + depth * (height - horizonY);
        const alpha = Math.min(0.085, depth * 0.095);
        ctx.strokeStyle = `rgba(45, 212, 191, ${alpha.toFixed(4)})`;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
      }

      ctx.restore();
    };

    const drawBackdrop = (time: number) => {
      // Deep obsidian black base
      ctx.fillStyle = '#020407';
      ctx.fillRect(0, 0, width, height);

      // Subtle atmospheric aurora glow — top-left teal
      const breathe = 0.85 + Math.sin(time * 0.00045) * 0.15;
      const g1 = ctx.createRadialGradient(
        width * 0.16,
        height * 0.14,
        10,
        width * 0.16,
        height * 0.14,
        Math.max(width, height) * 0.56
      );
      g1.addColorStop(0, `rgba(20, 184, 166, ${(0.09 * breathe).toFixed(4)})`);
      g1.addColorStop(0.5, 'rgba(15, 23, 42, 0.04)');
      g1.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = g1;
      ctx.fillRect(0, 0, width, height);

      // Subtle atmospheric glow — right cyan/indigo
      const g2 = ctx.createRadialGradient(
        width * 0.84,
        height * 0.28,
        10,
        width * 0.84,
        height * 0.28,
        Math.max(width, height) * 0.52
      );
      g2.addColorStop(0, `rgba(56, 189, 248, ${(0.075 * breathe).toFixed(4)})`);
      g2.addColorStop(0.45, 'rgba(67, 56, 202, 0.045)');
      g2.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = g2;
      ctx.fillRect(0, 0, width, height);

      // Soft bottom-center horizon glow
      const g3 = ctx.createRadialGradient(
        width * 0.5,
        height * 0.92,
        10,
        width * 0.5,
        height * 0.92,
        Math.max(width, height) * 0.48
      );
      g3.addColorStop(0, 'rgba(45, 212, 191, 0.055)');
      g3.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = g3;
      ctx.fillRect(0, 0, width, height);

      // Subtle interactive cursor illumination
      if (pointer.active) {
        const gp = ctx.createRadialGradient(pointer.x, pointer.y, 4, pointer.x, pointer.y, 260);
        gp.addColorStop(0, 'rgba(45, 212, 191, 0.085)');
        gp.addColorStop(0.5, 'rgba(56, 189, 248, 0.025)');
        gp.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = gp;
        ctx.fillRect(0, 0, width, height);
      }

      drawPerspectiveGrid(time);
    };

    const step = (now: number) => {
      const dt = Math.min(2.2, Math.max(0.5, (now - lastTime) / 16.667));
      lastTime = now;
      frame++;

      if (document.hidden && !prefersReduced) {
        rafId = requestAnimationFrame(step);
        return;
      }

      drawBackdrop(now);

      // Periodic calm radar sweep from a beacon particle
      if (!prefersReduced && frame % 165 === 0 && particles.length > 0) {
        const beacons = particles.filter((p) => p.isBeacon);
        if (beacons.length > 0) {
          const b = beacons[Math.floor(Math.random() * beacons.length)];
          emitRing(b.x, b.y, b.color, 185, 0);
        }
      }

      // Update & draw expanding radar/shockwave rings
      for (let i = rings.length - 1; i >= 0; i--) {
        const r = rings[i];
        r.radius += r.speed * dt;
        const life = 1 - r.radius / r.maxRadius;
        if (life <= 0) {
          rings.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.strokeStyle = `rgba(${r.color[0]}, ${r.color[1]}, ${r.color[2]}, ${(r.alpha * life * life).toFixed(4)})`;
        ctx.lineWidth = r.pushForce > 0 ? 1.5 : 1.0;
        ctx.beginPath();
        ctx.arc(r.x, r.y, r.radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      const maxDist = Math.min(185, Math.max(115, width * 0.125));
      const maxDistSq = maxDist * maxDist;
      const pointerRadius = 210;
      const pointerRadiusSq = pointerRadius * pointerRadius;

      // Update particle physics
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        if (!prefersReduced) {
          // Gentle curl drift for fluid cinematic motion
          const curlX = Math.sin(p.y * 0.004 + now * 0.00025 + p.phase) * 0.0045;
          const curlY = Math.cos(p.x * 0.004 - now * 0.00022 + p.phase) * 0.0045;
          p.vx += curlX * dt;
          p.vy += curlY * dt;

          // Pointer gravity + subtle orbital swirl
          if (pointer.active) {
            const dx = pointer.x - p.x;
            const dy = pointer.y - p.y;
            const distSq = dx * dx + dy * dy;
            if (distSq > 9 && distSq < pointerRadiusSq) {
              const dist = Math.sqrt(distSq);
              const pull = (1 - dist / pointerRadius) * 0.022 / p.mass;
              p.vx += ((dx / dist) * pull - (dy / dist) * pull * 0.35) * dt;
              p.vy += ((dy / dist) * pull + (dx / dist) * pull * 0.35) * dt;
            }
          }

          // Click shockwave impulse
          for (let k = 0; k < rings.length; k++) {
            const r = rings[k];
            if (r.pushForce <= 0) continue;
            const dx = p.x - r.x;
            const dy = p.y - r.y;
            const dist = Math.sqrt(dx * dx + dy * dy);
            const band = Math.abs(dist - r.radius);
            if (dist > 1 && band < 28) {
              const f = ((1 - band / 28) * r.pushForce * 0.09) / p.mass;
              p.vx += (dx / dist) * f * dt;
              p.vy += (dy / dist) * f * dt;
            }
          }

          // Velocity damping + speed cap
          const damping = Math.pow(0.992, dt);
          p.vx *= damping;
          p.vy *= damping;

          const speed = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
          const minSpeed = 0.08;
          const maxSpeed = 1.6;
          if (speed > maxSpeed) {
            p.vx = (p.vx / speed) * maxSpeed;
            p.vy = (p.vy / speed) * maxSpeed;
          } else if (speed < minSpeed) {
            p.vx += (Math.cos(p.phase + now * 0.001) * 0.015);
            p.vy += (Math.sin(p.phase + now * 0.001) * 0.015);
          }

          p.x += p.vx * dt;
          p.y += p.vy * dt;

          // Seamless edge wrap
          const pad = 24;
          if (p.x < -pad) p.x = width + pad;
          else if (p.x > width + pad) p.x = -pad;
          if (p.y < -pad) p.y = height + pad;
          else if (p.y > height + pad) p.y = -pad;
        }
      }

      // Pairwise proximity repulsion & energy mesh links
      ctx.save();
      ctx.lineWidth = 0.85;
      for (let i = 0; i < particles.length; i++) {
        const a = particles[i];
        for (let j = i + 1; j < particles.length; j++) {
          const b = particles[j];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const distSq = dx * dx + dy * dy;
          if (distSq > maxDistSq || distSq < 0.01) continue;

          const dist = Math.sqrt(distSq);
          // Mild short-range repulsion to keep mesh realistic & spaced
          if (!prefersReduced && dist < 44) {
            const rep = ((44 - dist) / 44) * 0.012;
            const nx = dx / dist;
            const ny = dy / dist;
            a.vx -= nx * rep * dt;
            a.vy -= ny * rep * dt;
            b.vx += nx * rep * dt;
            b.vy += ny * rep * dt;
          }

          const strength = 1 - dist / maxDist;
          const alpha = strength * strength * 0.24;
          const r = Math.round((a.color[0] + b.color[0]) * 0.5);
          const g = Math.round((a.color[1] + b.color[1]) * 0.5);
          const bl = Math.round((a.color[2] + b.color[2]) * 0.5);
          ctx.strokeStyle = `rgba(${r}, ${g}, ${bl}, ${alpha.toFixed(4)})`;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
      ctx.restore();

      // Draw luminous particles & beacons
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        const pulse = 0.78 + Math.sin(now * 0.0022 + p.phase) * 0.22;
        const [r, g, b] = p.color;

        // Soft halo
        const haloRadius = p.isBeacon ? p.radius * 7.5 : p.radius * 4.2;
        const halo = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, haloRadius);
        halo.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${(p.alpha * 0.36 * pulse).toFixed(4)})`);
        halo.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(p.x, p.y, haloRadius, 0, Math.PI * 2);
        ctx.fill();

        // Core
        ctx.fillStyle = `rgba(${Math.min(255, r + 55)}, ${Math.min(255, g + 55)}, ${Math.min(255, b + 55)}, ${(p.alpha * pulse).toFixed(4)})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.fill();
      }

      // Vignette overlay to keep edges pure cinematic black
      const vig = ctx.createRadialGradient(
        width * 0.5,
        height * 0.5,
        Math.min(width, height) * 0.34,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.78
      );
      vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
      vig.addColorStop(1, 'rgba(0, 0, 0, 0.72)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, width, height);

      if (!prefersReduced) {
        rafId = requestAnimationFrame(step);
      }
    };

    resize();
    window.addEventListener('resize', resize, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerleave', onPointerLeave, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });

    rafId = requestAnimationFrame(step);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerleave', onPointerLeave);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="netra-cinematic-bg"
      style={{
        position: 'fixed',
        inset: 0,
        width: '100vw',
        height: '100vh',
        zIndex: 0,
        pointerEvents: 'none',
        display: 'block',
        background: '#020407',
      }}
    />
  );
}
