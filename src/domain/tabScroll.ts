export interface WheelSample {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  shiftKey: boolean;
  timeStamp: number;
}

export interface TabWheelTracker {
  lastHorizontalTrackpadAt: number;
  lastVerticalEventAt: number;
}

export function createTabWheelTracker(): TabWheelTracker {
  return {
    lastHorizontalTrackpadAt: -Infinity,
    lastVerticalEventAt: -Infinity,
  };
}

/**
 * Decide si un evento `wheel` sobre la barra de pestañas debe convertirse
 * de scroll vertical a desplazamiento horizontal (rueda de mouse), o dejarse
 * pasar de forma nativa (gestos horizontales o inercia de touchpad/trackpad).
 *
 * Retorna `null` cuando el navegador debe manejar el evento nativamente (touchpad),
 * o el delta horizontal en píxeles a aplicar cuando proviene de una rueda de mouse.
 */
export function resolveTabWheelDelta(sample: WheelSample, tracker: TabWheelTracker): number | null {
  const { deltaX, deltaY, deltaMode, shiftKey, timeStamp } = sample;
  const absX = Math.abs(deltaX);
  const absY = Math.abs(deltaY);

  // Cualquier gesto con componente horizontal (trackpad 2 dedos izq/der o rueda tilt):
  // registramos actividad de trackpad y dejamos que el scroll horizontal nativo actúe.
  if (absX > 0.5) {
    tracker.lastHorizontalTrackpadAt = timeStamp;
    return null;
  }

  if (absY === 0) return null;

  // Shift + rueda vertical: intención explícita de desplazar horizontalmente.
  if (shiftKey) {
    const scale = deltaMode === 1 ? 28 : deltaMode === 2 ? 120 : 1;
    return deltaY * scale;
  }

  // Si hace menos de 260ms hubo gesto horizontal de trackpad, ignora la cola vertical
  // para que la inercia del touchpad no salte al terminar el gesto.
  if (timeStamp - tracker.lastHorizontalTrackpadAt < 260) {
    return null;
  }

  // deltaMode !== 0 (LINE o PAGE) siempre proviene de rueda de mouse discreta.
  if (deltaMode !== 0) {
    tracker.lastVerticalEventAt = timeStamp;
    const scale = deltaMode === 1 ? 28 : 120;
    return deltaY * scale;
  }

  // En modo píxeles (deltaMode === 0):
  // - Rueda de mouse estándar emite pasos discretos grandes (|deltaY| >= 40, enteros como 48/53/100/120).
  // - Touchpad emite ráfagas rápidas (< 40ms entre eventos) con deltas pequeños (1..25px) o fraccionarios.
  const dt = timeStamp - tracker.lastVerticalEventAt;
  tracker.lastVerticalEventAt = timeStamp;

  const isFractional = Math.abs(deltaY - Math.round(deltaY)) > 0.001;
  const isTrackpadMicroBurst = absY < 16 && dt < 40;
  if (isFractional || isTrackpadMicroBurst) {
    return null;
  }

  // Rueda de mouse estándar o de alta resolución deliberada (sin deltaX)
  return deltaY;
}
