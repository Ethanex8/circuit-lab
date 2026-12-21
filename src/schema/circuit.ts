import { z } from 'zod';

export const RotationSchema = z.union([
  z.literal(0),
  z.literal(90),
  z.literal(180),
  z.literal(270),
]);

export const GridPlacementSchema = z.object({
  x: z.number().int(),
  y: z.number().int(),
  rotation: RotationSchema.default(0),
  flip: z.boolean().optional(),
});

export const WaveformTypeSchema = z.enum(['dc', 'sine', 'step', 'pulse', 'pwm', 'am']);

export const SourceParamsSchema = z.object({
  waveform: WaveformTypeSchema,
  dc: z.number().finite().optional(),
  amplitude: z.number().finite().optional(),
  frequency: z.number().finite().positive().optional(),
  phase: z.number().finite().optional(),
  modFrequency: z.number().finite().positive().optional(),
  modIndex: z.number().finite().min(0).max(1).optional(),
  vLow: z.number().finite().optional(),
  vHigh: z.number().finite().optional(),
  delay: z.number().finite().nonnegative().optional(),
  riseTime: z.number().finite().positive().optional(),
  fallTime: z.number().finite().positive().optional(),
  pulseWidth: z.number().finite().nonnegative().optional(),
  period: z.number().finite().positive().optional(),
  dutyCycle: z.number().finite().min(0.01).max(0.99).optional(),
});

const BaseComponentSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  grid: GridPlacementSchema,
});

export const GroundComponentSchema = BaseComponentSchema.extend({
  type: z.literal('ground'),
  params: z.object({}).default({}),
});

export const ResistorComponentSchema = BaseComponentSchema.extend({
  type: z.literal('resistor'),
  params: z.object({
    resistance: z.number().finite().positive(),
  }),
});

export const CapacitorComponentSchema = BaseComponentSchema.extend({
  type: z.literal('capacitor'),
  params: z.object({
    capacitance: z.number().finite().positive(),
    initialVoltage: z.number().finite().optional(),
  }),
});

export const InductorComponentSchema = BaseComponentSchema.extend({
  type: z.literal('inductor'),
  params: z.object({
    inductance: z.number().finite().positive(),
    initialCurrent: z.number().finite().optional(),
    rSeries: z.number().finite().nonnegative().optional(),
  }),
});

export const VoltageSourceComponentSchema = BaseComponentSchema.extend({
  type: z.literal('voltage_source'),
  params: SourceParamsSchema,
});

export const CurrentSourceComponentSchema = BaseComponentSchema.extend({
  type: z.literal('current_source'),
  params: SourceParamsSchema,
});

export const SwitchEventSchema = z.object({
  t: z.number().finite().nonnegative(),
  closed: z.boolean(),
});

export const SwitchComponentSchema = BaseComponentSchema.extend({
  type: z.literal('switch'),
  params: z.object({
    initialClosed: z.boolean(),
    rOn: z.number().finite().positive().optional(),
    rOff: z.number().finite().positive().optional(),
    events: z.array(SwitchEventSchema).optional(),
  }),
});

export const DiodeBaseParamsSchema = z.object({
  is: z.number().finite().positive().optional(),
  n: z.number().finite().positive().optional(),
  rs: z.number().finite().nonnegative().optional(),
  bv: z.number().finite().positive().optional(),
  color: z.string().optional(),
});

export const DiodeComponentSchema = BaseComponentSchema.extend({
  type: z.literal('diode'),
  params: DiodeBaseParamsSchema.default({}),
});

export const LedComponentSchema = BaseComponentSchema.extend({
  type: z.literal('led'),
  params: DiodeBaseParamsSchema.default({}),
});

export const ZenerComponentSchema = BaseComponentSchema.extend({
  type: z.literal('zener'),
  params: DiodeBaseParamsSchema.default({}),
});

export const OpAmpComponentSchema = BaseComponentSchema.extend({
  type: z.literal('opamp'),
  params: z
    .object({
      gain: z.number().finite().positive().optional(),
      vcc: z.number().finite().optional(),
      vee: z.number().finite().optional(),
      rIn: z.number().finite().positive().optional(),
      rOut: z.number().finite().positive().optional(),
    })
    .default({}),
});

export const BufferComponentSchema = BaseComponentSchema.extend({
  type: z.literal('buffer'),
  params: z
    .object({
      vHigh: z.number().finite().optional(),
      vLow: z.number().finite().optional(),
      vThreshold: z.number().finite().optional(),
      gain: z.number().finite().positive().optional(),
      rIn: z.number().finite().positive().optional(),
      rOut: z.number().finite().positive().optional(),
      clampDiode: z.boolean().optional(),
    })
    .default({}),
});

export const BjtComponentSchema = BaseComponentSchema.extend({
  type: z.literal('bjt'),
  params: z.object({
    polarity: z.enum(['npn', 'pnp']),
    is: z.number().finite().positive().optional(),
    bf: z.number().finite().positive().optional(),
    br: z.number().finite().positive().optional(),
    vaf: z.number().finite().positive().optional(),
  }),
});

export const MosfetComponentSchema = BaseComponentSchema.extend({
  type: z.literal('mosfet'),
  params: z.object({
    polarity: z.enum(['nmos', 'pmos']),
    vth: z.number().finite().optional(),
    kp: z.number().finite().positive().optional(),
    lambda: z.number().finite().nonnegative().optional(),
  }),
});

export const ComponentSchema = z.discriminatedUnion('type', [
  GroundComponentSchema,
  ResistorComponentSchema,
  CapacitorComponentSchema,
  InductorComponentSchema,
  VoltageSourceComponentSchema,
  CurrentSourceComponentSchema,
  SwitchComponentSchema,
  DiodeComponentSchema,
  LedComponentSchema,
  ZenerComponentSchema,
  OpAmpComponentSchema,
  BufferComponentSchema,
  BjtComponentSchema,
  MosfetComponentSchema,
]);

export const WireSchema = z.object({
  id: z.string().min(1),
  points: z.array(z.tuple([z.number().int(), z.number().int()])).min(2),
});

export const NetLabelSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  x: z.number().int(),
  y: z.number().int(),
});

export const ControlSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  componentId: z.string().min(1),
  param: z.string().min(1),
  kind: z.enum(['slider', 'toggle']),
  min: z.number().finite().optional(),
  max: z.number().finite().optional(),
  step: z.number().finite().positive().optional(),
  scale: z.enum(['linear', 'log']).optional(),
  unit: z.string().optional(),
});

export const PresetSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  description: z.string(),
  overrides: z.record(z.string(), z.record(z.string(), z.union([z.number(), z.boolean()]))),
});

export const TimelineEventSchema = z.object({
  t: z.number().finite().nonnegative(),
  label: z.string().min(1),
  description: z.string().min(1),
  focusComponentId: z.string().optional(),
});

export const ProbeSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  color: z.string().min(1),
  kind: z.enum(['nodeVoltage', 'diffVoltage', 'branchCurrent', 'power']),
  target: z.string().min(1),
  targetNeg: z.string().optional(),
});

export const CategorySchema = z.enum([
  'Passive & Transients',
  'Diodes & Power',
  'Op-Amps',
  'Transistors',
  'Switching Converters',
]);

export const DifficultySchema = z.enum(['Beginner', 'Intermediate', 'Advanced']);

export const CircuitSpecSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  title: z.string().min(1),
  category: CategorySchema,
  difficulty: DifficultySchema,
  tags: z.array(z.string()),
  source: z.object({
    book: z.string().min(1),
    chapter: z.string().optional(),
    figure: z.string().optional(),
    notes: z.string().optional(),
  }),
  summary: z.string().min(1),
  takeaways: z.array(z.string()).min(1),
  simulation: z.object({
    duration: z.number().finite().positive(),
    dt: z.number().finite().positive(),
    outputPoints: z.number().int().min(50).max(2000).optional(),
    initialCondition: z.enum(['zero', 'dc_op']),
    defaultSpeed: z.number().finite().positive().optional(),
    voltageRange: z.tuple([z.number().finite(), z.number().finite()]).optional(),
  }),
  components: z.array(ComponentSchema).min(2),
  wires: z.array(WireSchema),
  netLabels: z.array(NetLabelSchema).default([]),
  controls: z.array(ControlSchema).default([]),
  presets: z.array(PresetSchema).default([]),
  events: z.array(TimelineEventSchema).default([]),
  probes: z.array(ProbeSchema).default([]),
  verifyTolerance: z.number().finite().positive().max(0.1).optional(),
});

export type Rotation = z.infer<typeof RotationSchema>;
export type GridPlacement = z.infer<typeof GridPlacementSchema>;
export type SourceParams = z.infer<typeof SourceParamsSchema>;
export type ComponentSpec = z.infer<typeof ComponentSchema>;
export type ComponentType = ComponentSpec['type'];
export type WireSpec = z.infer<typeof WireSchema>;
export type NetLabelSpec = z.infer<typeof NetLabelSchema>;
export type ControlSpec = z.infer<typeof ControlSchema>;
export type PresetSpec = z.infer<typeof PresetSchema>;
export type TimelineEventSpec = z.infer<typeof TimelineEventSchema>;
export type ProbeSpec = z.infer<typeof ProbeSchema>;
export type CircuitCategory = z.infer<typeof CategorySchema>;
export type CircuitDifficulty = z.infer<typeof DifficultySchema>;
export type CircuitSpec = z.infer<typeof CircuitSpecSchema>;

export function applyOverrides(
  spec: CircuitSpec,
  overrides: Record<string, Record<string, number | boolean>>
): CircuitSpec {
  const keys = Object.keys(overrides);
  if (keys.length === 0) return spec;

  const components = spec.components.map((comp) => {
    const patch = overrides[comp.id];
    if (!patch) return comp;
    return {
      ...comp,
      params: {
        ...comp.params,
        ...patch,
      },
    } as ComponentSpec;
  });

  return {
    ...spec,
    components,
  };
}
