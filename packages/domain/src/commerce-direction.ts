import { z } from 'zod';

// Coordinates are percentages of the visually upright photo, never encoded
// JPEG coordinates. The original stays attached to the owning session.
const unit = z.number().min(0).max(1);
export const productRegionSchema = z
  .object({
    x: unit,
    y: unit,
    w: unit.min(0.03),
    h: unit.min(0.03),
  })
  .strict()
  .refine((r) => r.x + r.w <= 1.000001 && r.y + r.h <= 1.000001, '选区不能超出原图。');
export type ProductRegion = z.infer<typeof productRegionSchema>;

const geometrySchema = z
  .object({
    axis: z.enum(['vertical', 'horizontal', 'diagonal', 'balanced']),
    busy: z.boolean(),
  })
  .strict();
const emphasis = z.enum(['upper', 'middle', 'lower', 'even']);
const edgeColors = z.array(z.enum(['blue', 'cyan', 'magenta', 'red', 'amber', 'green'])).max(2);
export const sampleProfileSchema = z
  .object({
    version: z.literal(1),
    fingerprint: z.string().regex(/^[0-9a-f]{32}$/),
    tone: z.enum(['warm', 'cool', 'green', 'violet', 'neutral']),
    light: z.enum(['bright', 'mid', 'low']),
    ground: z.enum(['clear', 'light', 'dark', 'mixed']),
    contrast: z.enum(['flat', 'soft', 'high']),
    clarity: z.enum(['limited', 'usable']),
    palette: z
      .array(z.string().regex(/^[0-9a-f]{6}$/))
      .min(1)
      .max(3),
    angle: z.enum(['left', 'right', 'even']),
    geometry: geometrySchema.optional(),
    // A measured upper contour, never a claim about the product type.
    upperArc: z.literal(true).optional(),
    // Photo measurements only. Old paid references omit both.
    emphasis: emphasis.optional(),
    edgeColors: edgeColors.optional(),
    marks: z.number().int().min(5).max(16).optional(),
    structure: z.string().regex(/^[0-9a-f]{16}$/),
    // Two opposing curved boundaries above one tall color field in low light.
    rimAboveColumn: z.literal(true).optional(),
  })
  .strict();
export type SampleProfile = z.infer<typeof sampleProfileSchema>;
export const sampleRequestSchema = z
  .object({
    sessionId: z.uuid(),
    id: z.uuid(),
    role: z.enum(['product', 'background', 'style']),
    cameraVersion: z.literal(4).optional(),
    readUpperArc: z.literal(true).optional(),
    region: productRegionSchema.optional(),
  })
  .strict();
const directionNumber = z.number().int().min(0).max(15);
export const studyAreaSchema = z.enum(['upper', 'middle', 'lower', 'edge']);
export type StudyArea = z.infer<typeof studyAreaSchema>;
const previousVariants = z.array(directionNumber).max(12).optional();
const framingHistory = z
  .object({
    set: previousVariants,
    detail: previousVariants,
    custom: previousVariants,
    background: previousVariants,
    style: previousVariants,
  })
  .strict();
const deliveredRooms = z
  .array(directionNumber)
  .min(1)
  .max(3)
  .refine((v) => new Set(v).size === v.length)
  .optional();
export const sampleReportSchema = z
  .object({
    profile: sampleProfileSchema,
    recent: z.array(directionNumber).max(3),
    historyAvailable: z.boolean(),
    recentStudies: z.array(studyAreaSchema).min(1).max(2).optional(),
    recentRooms: deliveredRooms,
    adjacentRooms: deliveredRooms,
    framing: framingHistory.optional(),
    adjacentFraming: framingHistory.optional(),
    usedScenes: z.array(directionNumber).max(16).optional(),
    adjacentScenes: z.array(directionNumber).max(16).optional(),
    positionScenes: z.array(z.array(directionNumber).max(5)).max(5).optional(),
    earlierPositions: z.array(z.array(directionNumber).max(16)).max(5).optional(),
    otherPositions: z.array(z.array(directionNumber).max(16)).max(5).optional(),
  })
  .strict();
export type SampleReport = z.infer<typeof sampleReportSchema>;
export const photoViewSchema = z.enum(['visible', 'front', 'side', 'back', 'detail', 'packaging']);
export const photoEvidenceSchema = z
  .object({
    id: z.uuid(),
    role: z.enum(['primary', 'supplement', 'member', 'style', 'background']),
    region: productRegionSchema.optional(),
    view: photoViewSchema.optional(),
    profile: sampleProfileSchema.optional(),
  })
  .strict();
export type PhotoEvidence = z.infer<typeof photoEvidenceSchema>;

const studioEdition = z.literal([
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23,
]);

export function isGuidedNightEdition(version?: number): version is 21 | 22 | 23 {
  return version === 21 || version === 22 || version === 23;
}

export function requiresNightRim(version?: number): version is 17 | 19 | 21 | 22 | 23 {
  return version === 17 || version === 19 || isGuidedNightEdition(version);
}

export function isNightEdition(version?: number): version is 14 | 15 | 17 | 19 | 21 | 22 | 23 {
  return version === 14 || version === 15 || requiresNightRim(version);
}

export function isCropOnlyStudy(version?: number): version is 18 | 20 {
  return version === 18 || version === 20;
}

export function isFramedStudy(version?: number): version is 16 | 18 | 20 {
  return version === 16 || isCropOnlyStudy(version);
}

// All close-up editions share the same four areas in paid history.
export function isAutoStudy(version?: number): version is 8 | 16 | 18 | 20 {
  return version === 8 || isFramedStudy(version);
}

// A direction is the recipe for the set. A slot records the camera it
// actually uses. V13 reuses V12 except for a direction-bound whole study.
// Never count that study as a room, a macro, or a new source of perspective.
export function studioBase(version?: z.infer<typeof studioEdition>) {
  // The dark sets never inherit a cover or its lighting.
  // A framed study only changes the automatic detail.
  return version === 13 || isNightEdition(version) || isFramedStudy(version) ? 12 : version;
}

export function usesStagedCover(version?: number): version is 10 | 11 | 12 {
  return version === 10 || version === 11 || version === 12;
}

export function usesRoomSeries(version?: number): version is 9 | 10 | 11 | 12 {
  return version === 9 || usesStagedCover(version);
}

// v1 is the shell used by the library. Its optional, separately versioned
// direction snapshot does not change the meaning of historical plans.
export const directionSchema = z
  .object({
    version: z.literal(2),
    groupId: z.uuid(),
    family: z.uuid().optional(),
    inputs: z.array(photoEvidenceSchema).min(1).max(26),
    pieces: z.number().int().min(1).max(100).optional(),
    variant: directionNumber,
    // Freeze the comparison set for replay. Missing on early v2 drafts.
    avoidScenes: z.array(directionNumber).max(16).optional(),
    // An optimized assignment is frozen just like the camera itself.
    arrangement: z.array(directionNumber).min(1).max(5).optional(),
    cameraVersion: z.union([z.literal(2), z.literal(3), z.literal(4)]).optional(),
    // Opt in only for new product photographs. Never re-direct a paid v4 shot.
    perspective: z.literal([1, 2, 3]).optional(),
    // Only the new opt-in route can select a purpose-compatible studio.
    styling: studioEdition.optional(),
    footwearPose: z.literal(1).optional(),
    // 1 is the original three-shot light. 2 binds a separate foreground to each physical set.
    sceneLight: z.literal([1, 2]).optional(),
    // Only the selected adjustment travels with a purchase, not mutable history.
    studyShift: z.literal([1, 2, 3]).optional(),
    override: z.record(z.uuid(), directionNumber).optional(),
    sampleScene: z.literal(true).optional(),
    referencePositions: z.record(z.uuid(), z.number().int().min(0).max(19)).optional(),
    creativeMain: z.boolean(),
    keepMood: z.boolean(),
    orientation: z.enum(['auto', 'toe-left', 'toe-right', 'handle-left', 'handle-right']),
    edited: z.array(z.uuid()).max(5),
    manual: z.boolean(),
  })
  .strict();
export type DirectionPlan = z.infer<typeof directionSchema>;
export const shotDesignSchema = z
  .object({
    version: z.literal(2),
    referencePosition: z.number().int().min(0).max(19).optional(),
    perspective: directionSchema.shape.perspective,
    styling: z
      .strictObject({
        version: studioEdition,
        sceneLight: directionSchema.shape.sceneLight,
        marks: sampleProfileSchema.shape.marks,
        subject: z.enum(['unknown', 'vessel', 'wrist', 'footwear', 'packaging', 'accessory']),
        look: z.enum(['neutral', 'edge', 'contrast', 'diffuse', 'warm', 'precise', 'natural']),
      })
      .optional(),
    source: z.enum([
      'sample',
      'suggested',
      'custom',
      'background',
      'recommended',
      'style',
      'faithful',
      'white',
    ]),
    environment: directionNumber,
    light: directionNumber,
    composition: directionNumber,
    evidence: directionNumber,
    surface: directionNumber,
    layout: directionNumber,
    mood: z.enum(['night', 'luminous', 'natural', 'neutral']),
    pieces: z.number().int().min(1).max(100).optional(),
    orientation: directionSchema.shape.orientation,
    sideRest: z.boolean().optional(),
    views: z.array(photoEvidenceSchema.omit({ id: true, profile: true })).max(10),
    // Measured palette is an observation about the photograph, not an assertion
    // about the material, function, or identity of the object.
    palette: sampleProfileSchema.shape.palette.optional(),
    photo: sampleProfileSchema
      .pick({ tone: true, angle: true, contrast: true, ground: true, edgeColors: true })
      .optional(),
    camera: z
      .object({
        angle: z.enum(['level', 'low', 'high']).optional(),
        whole: z.literal(true).optional(),
        daylight: z.literal(true).optional(),
      })
      .strict()
      .optional(),
    staging: z
      .object({
        revision: z.union([z.literal(3), z.literal(4)]).optional(),
        emphasis: emphasis.optional(),
        // The reference sets the mood, not the contours of the product.
        subject: sampleProfileSchema.pick({ tone: true, contrast: true }).optional(),
        kind: z.enum(['signature', 'graphic', 'context', 'study', 'balance']),
        axis: geometrySchema.shape.axis.optional(),
      })
      .strict()
      .optional(),
    limited: z.boolean(),
  })
  .strict();
export type ShotDesign = z.infer<typeof shotDesignSchema>;

export function physicalSet(kind?: NonNullable<ShotDesign['staging']>['kind']) {
  return kind === 'signature' || kind === 'context' || kind === 'balance';
}

// A detail, graphic or fixed location can carry an environment number
// without actually showing that set. Use only the paid camera recipe.
export function studioRoom(shot?: ShotDesign) {
  if (
    (shot?.styling?.version === 12 ||
      (isNightEdition(shot?.styling?.version) &&
        shot.mood === 'night' &&
        shot.styling.look === 'edge' &&
        shot.photo?.ground === 'dark' &&
        shot.photo.edgeColors?.length &&
        shot.orientation === 'auto' &&
        !shot.views[0]?.view &&
        (shot.staging?.kind === 'signature' || shot.staging?.kind === 'context'))) &&
    shot.source === 'sample' &&
    shot.staging?.revision === 4 &&
    physicalSet(shot.staging.kind) &&
    !shot.limited &&
    !shot.camera &&
    (shot.pieces ?? 1) === 1 &&
    shot.views.length === 1 &&
    shot.views[0]?.role === 'primary' &&
    !shot.views[0].region
  )
    return shot.environment;
}

// Only these whole-product frames may use the projection of an accepted
// creative cover. Older series intentionally used just the raw photo.
export function usesCoverProjection(shot: ShotDesign | undefined, cover: ShotDesign | undefined) {
  return (
    cover?.perspective === 3 &&
    usesStagedCover(cover.styling?.version) &&
    cover.source === 'sample' &&
    cover.staging?.kind === 'signature' &&
    shot?.perspective === 3 &&
    shot.styling?.version === (cover.styling.version === 12 ? 12 : 9) &&
    shot.source === 'sample' &&
    (shot.staging?.kind === 'context' || shot.staging?.kind === 'balance')
  );
}

// A night cover may supply geometry only. studioRoom also checks the
// automatic facing, the single uncut primary and the absence of a set lock.
export function usesNightCoverProjection(shot?: ShotDesign, cover?: ShotDesign) {
  return (
    isGuidedNightEdition(cover?.styling?.version) &&
    shot?.styling?.version === cover.styling.version &&
    cover.staging?.kind === 'signature' &&
    shot.staging?.kind === 'context' &&
    !cover.sideRest &&
    !shot.sideRest &&
    studioRoom(cover) !== undefined &&
    studioRoom(shot) !== undefined &&
    shot.environment !== cover.environment
  );
}

export function evidenceProblem(
  direction: DirectionPlan,
  products: string[],
  styles: string[],
  scene: string,
) {
  const refs = [...products, ...styles];
  if (
    direction.inputs.length !== refs.length ||
    direction.inputs.some((r, i) => {
      if (r.id !== refs[i]) return true;
      if (i >= products.length)
        return r.role !== (scene === 'product-main' ? 'background' : 'style') || !!r.region || !!r.view;
      return i === 0 ? r.role !== 'primary' : r.role !== 'supplement' && r.role !== 'member';
    })
  )
    return '证据必须与本组原图、视角和参考图一一对应。';
  const positions = direction.referencePositions;
  if (
    positions &&
    (scene !== 'clone' ||
      Object.keys(positions).length !== styles.length ||
      styles.some((id) => !Object.hasOwn(positions, id)) ||
      new Set(Object.values(positions)).size !== styles.length)
  )
    return '复刻取景编号与本次风格参考不匹配。';
  const members = direction.inputs.filter((r) => r.role === 'member');
  if (members.length && (!direction.pieces || direction.pieces < members.length + 1))
    return '请确认套装实际件数。';
  if (!direction.manual && direction.inputs.some((r) => !r.profile))
    return '图片观察未完成，请重新读取或切换手工策划。';
}
