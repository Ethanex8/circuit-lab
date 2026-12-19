import type { ComponentSpec, ComponentType, GridPlacement } from '../schema/circuit';

export interface PinDef {
  name: string;
  dx: number;
  dy: number;
}

export interface WorldPin {
  componentId: string;
  pinIndex: number;
  pinName: string;
  x: number;
  y: number;
}

const TWO_PIN_DEF: PinDef[] = [
  { name: 'p', dx: -1, dy: 0 },
  { name: 'n', dx: 1, dy: 0 },
];

const PIN_DEFS: Record<ComponentType, PinDef[]> = {
  ground: [{ name: 'gnd', dx: 0, dy: 0 }],
  resistor: TWO_PIN_DEF,
  capacitor: TWO_PIN_DEF,
  inductor: TWO_PIN_DEF,
  voltage_source: TWO_PIN_DEF,
  current_source: TWO_PIN_DEF,
  switch: TWO_PIN_DEF,
  diode: [
    { name: 'anode', dx: -1, dy: 0 },
    { name: 'cathode', dx: 1, dy: 0 },
  ],
  led: [
    { name: 'anode', dx: -1, dy: 0 },
    { name: 'cathode', dx: 1, dy: 0 },
  ],
  zener: [
    { name: 'anode', dx: -1, dy: 0 },
    { name: 'cathode', dx: 1, dy: 0 },
  ],
  opamp: [
    { name: 'in_n', dx: -2, dy: -1 },
    { name: 'in_p', dx: -2, dy: 1 },
    { name: 'out', dx: 2, dy: 0 },
  ],
  buffer: [
    { name: 'in', dx: -1, dy: 0 },
    { name: 'out', dx: 1, dy: 0 },
  ],
  bjt: [
    { name: 'base', dx: -1, dy: 0 },
    { name: 'collector', dx: 1, dy: -1 },
    { name: 'emitter', dx: 1, dy: 1 },
  ],
  mosfet: [
    { name: 'gate', dx: -1, dy: 0 },
    { name: 'drain', dx: 1, dy: -1 },
    { name: 'source', dx: 1, dy: 1 },
  ],
};

export function getPinDefs(type: ComponentType): PinDef[] {
  return PIN_DEFS[type];
}

/**
 * Transform a local pin offset into world grid coordinates.
 * Applies optional Y-flip first, then clockwise rotation in screen coords (+Y down).
 */
export function transformOffset(
  dx: number,
  dy: number,
  grid: GridPlacement
): { x: number; y: number } {
  const fx = dx;
  const fy = grid.flip ? -dy : dy;
  let rx = fx;
  let ry = fy;
  switch (grid.rotation) {
    case 0:
      rx = fx;
      ry = fy;
      break;
    case 90:
      rx = -fy;
      ry = fx;
      break;
    case 180:
      rx = -fx;
      ry = -fy;
      break;
    case 270:
      rx = fy;
      ry = -fx;
      break;
  }
  return {
    x: grid.x + rx,
    y: grid.y + ry,
  };
}

export function getComponentWorldPins(comp: ComponentSpec): WorldPin[] {
  const defs = PIN_DEFS[comp.type];
  return defs.map((def, idx) => {
    const pos = transformOffset(def.dx, def.dy, comp.grid);
    return {
      componentId: comp.id,
      pinIndex: idx,
      pinName: def.name,
      x: pos.x,
      y: pos.y,
    };
  });
}

export function coordKey(x: number, y: number): string {
  return `${x},${y}`;
}

export function parseCoordKey(key: string): [number, number] {
  const [xs, ys] = key.split(',');
  return [Number(xs), Number(ys)];
}
