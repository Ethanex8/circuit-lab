import { CircuitSpecSchema, type CircuitSpec } from '../schema/circuit';

const modules = import.meta.glob('../../circuits/*.circuit.json', {
  eager: true,
  import: 'default',
});

const CATEGORY_ORDER: Record<string, number> = {
  'Passive & Transients': 0,
  'Diodes & Power': 1,
  'Op-Amps': 2,
  Transistors: 3,
  'Switching Converters': 4,
};

export function loadCircuitLibrary(): CircuitSpec[] {
  const list: CircuitSpec[] = [];
  for (const [path, raw] of Object.entries(modules)) {
    const parsed = CircuitSpecSchema.safeParse(raw);
    if (parsed.success) {
      list.push(parsed.data);
    } else {
      console.error(`Invalid circuit file ${path}:`, parsed.error.issues);
    }
  }
  return list.sort((a, b) => {
    const ca = CATEGORY_ORDER[a.category] ?? 99;
    const cb = CATEGORY_ORDER[b.category] ?? 99;
    if (ca !== cb) return ca - cb;
    return a.title.localeCompare(b.title);
  });
}

export const CIRCUIT_LIBRARY: CircuitSpec[] = loadCircuitLibrary();
