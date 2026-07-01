// API configuration
// In development: uses localhost:8000
// In production/K8s: uses relative URL (same origin, routed by ingress)
export const API_BASE = import.meta.env.VITE_API_BASE || 'http://localhost:8000';
