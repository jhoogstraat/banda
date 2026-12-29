// Which of an environment's listening ports to show first. Shared with the mobile app.
import type { PreviewPort } from './gen/banda/v1/banda_pb.js';

// Dev servers' usual ports, most likely first; otherwise the lowest port.
const devPorts = [5173, 3000, 4321, 8080, 8000, 4200, 5000];
const rank = (port: number) => devPorts.indexOf(port) + 1 || 99;
export const pickPort = (ports: PreviewPort[]): number | undefined => ports.map((p) => p.port).sort((a, b) => rank(a) - rank(b) || a - b)[0];
