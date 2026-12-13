import { shouldAnimate } from "./animate";

export interface SmoothScrollOptions {
  /** Elemento interno que recibe rebote elástico en los extremos (ej. contenido de CodeMirror). */
  elasticTarget?: HTMLElement;
  /** Factor de suavizado independiente del framerate (mayor = más rápido). Default: 16. */
  speed?: number;
}

/**
 * Smooth Scrolling independiente de Hz (60Hz / 120Hz / 144Hz / 240Hz).
 * - Solo actúa mientras `shouldAnimate()` está activo (opción "Animaciones de interfaz").
 * - Distingue rueda de mouse (suavizado exponencial por `dt`) de touchpad/trackpad (inercia nativa del SO).
 * - Se cancela al instante si el usuario arrastra la barra de scroll o navega con teclado.
 */
export function attachSmoothScroll(scroller: HTMLElement, opts: SmoothScrollOptions = {}): () => void {
  const speed = opts.speed ?? 16;
  const elasticTarget = opts.elasticTarget ?? null;

  let targetX = 0;
  let targetY = 0;
  let curX = 0;
  let curY = 0;
  let animatingScroll = false;

  let ox = 0;
  let oy = 0;
  let rafId = 0;
  let lastFrameAt = 0;
  let lastWheelAt = -Infinity;
  let lastTrackpadAt = -Infinity;

  const cancelScrollGlide = () => {
    animatingScroll = false;
  };

  const applyElastic = () => {
    if (!elasticTarget) return;
    if (ox === 0 && oy === 0) {
      elasticTarget.style.transform = "";
    } else {
      elasticTarget.style.transform = `translate3d(${ox.toFixed(2)}px, ${oy.toFixed(2)}px, 0)`;
    }
  };

  const startLoop = () => {
    if (rafId) return;
    lastFrameAt = performance.now();
    rafId = requestAnimationFrame(tick);
  };

  const tick = (now: number) => {
    rafId = 0;
    const dtSec = Math.min(0.05, Math.max(0.001, (now - lastFrameAt) / 1000));
    lastFrameAt = now;

    if (!shouldAnimate()) {
      animatingScroll = false;
      ox = 0;
      oy = 0;
      applyElastic();
      return;
    }

    let keepGoing = false;

    if (animatingScroll) {
      // Si algo externo (teclado, barra de scroll, goToLine) movió el scroll, cedemos el control
      if (Math.abs(scroller.scrollTop - curY) > 2.5 || Math.abs(scroller.scrollLeft - curX) > 2.5) {
        animatingScroll = false;
      } else {
        const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
        const maxLeft = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
        targetY = Math.max(0, Math.min(maxTop, targetY));
        targetX = Math.max(0, Math.min(maxLeft, targetX));

        const alpha = 1 - Math.exp(-speed * dtSec);
        const dy = targetY - curY;
        const dx = targetX - curX;

        if (Math.abs(dy) < 0.35 && Math.abs(dx) < 0.35) {
          curY = targetY;
          curX = targetX;
          scroller.scrollTop = curY;
          scroller.scrollLeft = curX;
          animatingScroll = false;
        } else {
          curY += dy * alpha;
          curX += dx * alpha;
          scroller.scrollTop = curY;
          scroller.scrollLeft = curX;
          keepGoing = true;
        }
      }
    }

    if (elasticTarget && (ox !== 0 || oy !== 0)) {
      // Decaimiento de resorte independiente de Hz (equivalente a 0.82 por frame a 60Hz)
      const decay = Math.pow(0.82, dtSec * 60);
      ox *= decay;
      oy *= decay;
      if (Math.abs(ox) < 0.35 && Math.abs(oy) < 0.35) {
        ox = 0;
        oy = 0;
      } else {
        keepGoing = true;
      }
      applyElastic();
    }

    if (keepGoing) {
      rafId = requestAnimationFrame(tick);
    }
  };

  const isMouseWheel = (e: WheelEvent): boolean => {
    const absX = Math.abs(e.deltaX);
    const absY = Math.abs(e.deltaY);
    const dt = e.timeStamp - lastWheelAt;
    lastWheelAt = e.timeStamp;

    // Gesto diagonal/horizontal de trackpad: respetamos inercia nativa del SO
    if (absX > 0.5 && absY > 0.5) {
      lastTrackpadAt = e.timeStamp;
      return false;
    }
    if (e.deltaMode !== 0) return true;
    if (e.timeStamp - lastTrackpadAt < 240) return false;

    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    const isFractionalY = Math.abs(e.deltaY * dpr - Math.round(e.deltaY * dpr)) > 0.05;
    const isFractionalX = Math.abs(e.deltaX * dpr - Math.round(e.deltaX * dpr)) > 0.05;
    const isDiscreteStep = Math.max(absX, absY) >= 48 && dt >= 25;
    const isMicroBurst = Math.max(absX, absY) < 18 && dt < 40;
    if (!isDiscreteStep && (isFractionalY || isFractionalX || isMicroBurst)) {
      lastTrackpadAt = e.timeStamp;
      return false;
    }
    return true;
  };

  const onWheel = (e: WheelEvent) => {
    if (!shouldAnimate() || e.ctrlKey || e.metaKey || e.defaultPrevented) return;

    const { scrollTop, scrollLeft, scrollHeight, scrollWidth, clientHeight, clientWidth } = scroller;
    const maxTop = Math.max(0, scrollHeight - clientHeight);
    const maxLeft = Math.max(0, scrollWidth - clientWidth);

    const scaleY = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? clientHeight * 0.85 : 1;
    const scaleX = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? clientWidth * 0.85 : 1;
    let dx = e.deltaX * scaleX;
    let dy = e.deltaY * scaleY;
    if (e.shiftKey && dx === 0 && dy !== 0) {
      dx = dy;
      dy = 0;
    }

    // 1. Rebote elástico en los extremos (si aplica)
    if (elasticTarget) {
      const atTop = scrollTop <= 0 && dy < 0;
      const atBottom = scrollTop >= maxTop - 1 && dy > 0;
      const atLeft = scrollLeft <= 0 && dx < 0;
      const atRight = scrollLeft >= maxLeft - 1 && dx > 0;
      let consumedY = false;
      let consumedX = false;

      if (atTop || atBottom || (Math.abs(oy) > 0.5 && dy !== 0)) {
        const resistance = 1 / (1 + Math.abs(oy) / 85);
        oy = Math.max(-90, Math.min(90, oy - dy * 0.35 * resistance));
        if (Math.abs(oy) < 0.5) oy = 0;
        consumedY = true;
      }
      if (atLeft || atRight || (Math.abs(ox) > 0.5 && dx !== 0)) {
        const resistance = 1 / (1 + Math.abs(ox) / 85);
        ox = Math.max(-70, Math.min(70, ox - dx * 0.35 * resistance));
        if (Math.abs(ox) < 0.5) ox = 0;
        consumedX = true;
      }

      if (consumedY || consumedX) {
        if (consumedY) dy = 0;
        if (consumedX) dx = 0;
        applyElastic();
        startLoop();
        if (dy === 0 && dx === 0) {
          e.preventDefault();
          cancelScrollGlide();
          return;
        }
      }
    }

    // 2. Smooth scrolling para rueda de mouse (el touchpad sigue 100% nativo)
    if (!isMouseWheel(e)) {
      cancelScrollGlide();
      return;
    }

    const canScrollY = maxTop > 0 && dy !== 0;
    const canScrollX = maxLeft > 0 && dx !== 0;
    if (!canScrollY && !canScrollX) return;

    e.preventDefault();
    if (!animatingScroll) {
      curY = scrollTop;
      curX = scrollLeft;
      targetY = scrollTop;
      targetX = scrollLeft;
      animatingScroll = true;
    }
    targetY = Math.max(0, Math.min(maxTop, targetY + dy));
    targetX = Math.max(0, Math.min(maxLeft, targetX + dx));
    startLoop();
  };

  scroller.addEventListener("wheel", onWheel, { passive: false });
  scroller.addEventListener("pointerdown", cancelScrollGlide, { passive: true });
  scroller.addEventListener("keydown", cancelScrollGlide, { passive: true });

  return () => {
    scroller.removeEventListener("wheel", onWheel);
    scroller.removeEventListener("pointerdown", cancelScrollGlide);
    scroller.removeEventListener("keydown", cancelScrollGlide);
    if (rafId) cancelAnimationFrame(rafId);
    if (elasticTarget) elasticTarget.style.transform = "";
  };
}
