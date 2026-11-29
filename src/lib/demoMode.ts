declare const __IS_DEMO_MODE__: boolean | undefined;

/**
 * true solo en compilaciones de demostración (`vite build --mode demo`).
 * En producción (Render) es false en tiempo de compilación, sin bypass posible.
 */
export const IS_DEMO_MODE = typeof __IS_DEMO_MODE__ === "boolean" ? __IS_DEMO_MODE__ : false;
