/** Base URL of the RRDA API. Build-time override via VITE_RRDA_API_URL. */
export const API_BASE: string = import.meta.env.VITE_RRDA_API_URL || 'http://localhost:4000';
