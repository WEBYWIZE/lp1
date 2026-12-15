import { useEffect, useRef } from 'react';
import { motion } from 'motion/react';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  alpha: number;
  phase: number;
}

export function LiveBackground() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animId = 0;
    let width = 0;
    let height = 0;
    let dpr = 1;
    let particles: Particle[] = [];
    const pointer = { x: -9999, y: -9999, active: false };

    const initParticles = () => {
      const isMobile = width < 768;
      const count = isMobile ? 22 : 42;
      particles = Array.from({ length: count }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * (isMobile ? 0.35 : 0.48),
        vy: (Math.random() - 0.5) * (isMobile ? 0.35 : 0.48) - 0.08,
        radius: Math.random() * 2.2 + 1.4,
        alpha: Math.random() * 0.32 + 0.14,
        phase: Math.random() * Math.PI * 2,
      }));
    };

    const resize = () => {
      const parent = canvas.parentElement;
      width = parent ? parent.clientWidth : window.innerWidth;
      height = parent ? parent.clientHeight : window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (particles.length === 0) {
        initParticles();
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = e.clientX - rect.left;
      pointer.y = e.clientY - rect.top;
      pointer.active = true;
    };

    const handlePointerLeave = () => {
      pointer.active = false;
    };

    resize();
    window.addEventListener('resize', resize, { passive: true });
    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerleave', handlePointerLeave, {
      passive: true,
    });

    const maxDist = width < 768 ? 105 : 140;

    const render = (now: number) => {
      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];

        // Gentle pointer attraction/ripple
        if (pointer.active) {
          const dx = pointer.x - p.x;
          const dy = pointer.y - p.y;
          const distSq = dx * dx + dy * dy;
          if (distSq < 26000 && distSq > 4) {
            const force = (1 - Math.sqrt(distSq) / 160) * 0.014;
            p.vx += (dx / Math.sqrt(distSq)) * force;
            p.vy += (dy / Math.sqrt(distSq)) * force;
          }
        }

        // Dampen velocity softly
        p.vx *= 0.992;
        p.vy *= 0.992;

        // Keep gentle minimum drift alive
        if (Math.abs(p.vx) < 0.12) p.vx += (Math.random() - 0.5) * 0.03;
        if (Math.abs(p.vy) < 0.12) p.vy += (Math.random() - 0.5) * 0.03;

        p.x += p.vx;
        p.y += p.vy;

        // Seamless wrap-around
        if (p.x < -16) p.x = width + 16;
        if (p.x > width + 16) p.x = -16;
        if (p.y < -16) p.y = height + 16;
        if (p.y > height + 16) p.y = -16;

        // Subtle pulse
        const pulse = 0.78 + 0.22 * Math.sin(now * 0.002 + p.phase);

        // Draw connecting silk lines to nearby particles
        for (let j = i + 1; j < particles.length; j++) {
          const q = particles[j];
          const dx = p.x - q.x;
          const dy = p.y - q.y;
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist < maxDist) {
            const lineAlpha = (1 - dist / maxDist) * 0.13;
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(q.x, q.y);
            ctx.strokeStyle = `rgba(109, 29, 242, ${lineAlpha.toFixed(3)})`;
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        }

        // Draw soft glowing node
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius * pulse, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(124, 42, 232, ${(p.alpha * pulse).toFixed(3)})`;
        ctx.fill();
      }

      animId = window.requestAnimationFrame(render);
    };

    animId = window.requestAnimationFrame(render);

    return () => {
      window.cancelAnimationFrame(animId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerleave', handlePointerLeave);
    };
  }, []);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden z-0"
    >
      {/* Layer 1: Live Flowing Aurora Gradient Orbs */}
      <motion.div
        animate={{
          x: [0, 36, -18, 0],
          y: [0, -28, 18, 0],
          scale: [1, 1.09, 0.96, 1],
        }}
        transition={{ duration: 12, repeat: Infinity, ease: 'easeInOut' }}
        className="absolute -top-24 -right-24 sm:-top-32 sm:right-[-8%] w-[360px] h-[340px] sm:w-[680px] sm:h-[580px] rounded-full bg-gradient-to-br from-[#9D6BFF]/42 via-[#C8ADFF]/36 to-transparent blur-3xl"
      />

      <motion.div
        animate={{
          x: [0, -32, 22, 0],
          y: [0, 30, -16, 0],
          scale: [1, 1.12, 0.94, 1],
        }}
        transition={{ duration: 14, repeat: Infinity, ease: 'easeInOut' }}
        className="absolute top-[22%] -left-24 sm:left-[-6%] w-[300px] h-[300px] sm:w-[520px] sm:h-[520px] rounded-full bg-gradient-to-tr from-[#7C2AE8]/26 via-[#D9C7FF]/32 to-transparent blur-3xl"
      />

      <motion.div
        animate={{
          x: [0, 26, -24, 0],
          y: [0, -22, 20, 0],
          scale: [1, 1.08, 0.95, 1],
        }}
        transition={{ duration: 16, repeat: Infinity, ease: 'easeInOut' }}
        className="absolute bottom-[-80px] right-[6%] w-[320px] h-[260px] sm:w-[560px] sm:h-[420px] rounded-full bg-gradient-to-tl from-[#8D41FF]/28 via-[#C4A6FF]/28 to-transparent blur-3xl"
      />

      {/* Layer 2: Flowing Animated Silk Light Ribbons */}
      <svg
        viewBox="0 0 1440 820"
        fill="none"
        preserveAspectRatio="none"
        className="absolute inset-0 w-full h-full opacity-70"
      >
        <defs>
          <linearGradient id="silk-wave-1" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#6D1DF2" stopOpacity="0" />
            <stop offset="50%" stopColor="#7C2AE8" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#A78BFA" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="silk-wave-2" x1="100%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#9353FF" stopOpacity="0" />
            <stop offset="50%" stopColor="#6D1DF2" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#C4B5FD" stopOpacity="0" />
          </linearGradient>
        </defs>

        <motion.path
          d="M-80 260 C 260 110, 560 410, 920 220 C 1180 80, 1340 240, 1520 170"
          stroke="url(#silk-wave-1)"
          strokeWidth="2.5"
          animate={{ y: [0, 18, 0] }}
          transition={{ duration: 8, repeat: Infinity, ease: 'easeInOut' }}
        />
        <motion.path
          d="M-60 560 C 310 430, 620 670, 980 480 C 1220 350, 1380 500, 1520 440"
          stroke="url(#silk-wave-2)"
          strokeWidth="2"
          animate={{ y: [0, -20, 0] }}
          transition={{ duration: 10, repeat: Infinity, ease: 'easeInOut' }}
        />
      </svg>

      {/* Layer 3: Live 60fps Connected Ambient Particle Network */}
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />
    </div>
  );
}
