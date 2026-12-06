export type ConcreteSceneId = 'portrait' | 'food' | 'silhouette' | 'light_rays';
export type SceneId = 'auto' | ConcreteSceneId;

export interface ScenePreset {
  id: SceneId;
  name: string;
  shortName: string;
  tagline: string;
  description: string;
  shootingTip: string;
  autoEditSummary: string;
  accentColor: string;
  badgeGradient: string;
  cardGradient: string;
  /** Lightweight CSS filter for live viewfinder mood preview */
  liveCssFilter: string;
  /** Preferred bounding-box height ratio [min, max] for zoom suggestions */
  idealHeightRange: [number, number];
  /** Default edit intensity (0-100) applied automatically after capture */
  defaultIntensity: number;
}

export const FOOD_LABELS = new Set([
  'bowl',
  'cup',
  'wine glass',
  'fork',
  'knife',
  'spoon',
  'banana',
  'apple',
  'sandwich',
  'orange',
  'broccoli',
  'carrot',
  'hot dog',
  'pizza',
  'donut',
  'cake',
  'dining table',
  'bottle',
]);

export const SCENE_PRESETS: Record<SceneId, ScenePreset> = {
  auto: {
    id: 'auto',
    name: 'AI Auto Scene',
    shortName: 'Auto',
    tagline: 'Deteksi Scene, Angle & AI Refine Poles',
    description:
      'AI otomatis membaca scene yang terlihat (Portrait, Food, Siluet, Sela Cahaya, atau Pemandangan), merekomendasikan angle pas, lalu memoles hasil foto.',
    shootingTip: 'Arahkan kamera ke objek — AI otomatis memilih scene & sudut terbaik.',
    autoEditSummary: 'Auto Scene Detect + AI Refine Poles (exposure, white balance, detail & tone)',
    accentColor: '#a78bfa',
    badgeGradient: 'from-violet-400 via-amber-300 to-emerald-400',
    cardGradient: 'from-violet-950/90 via-zinc-900 to-emerald-950/60',
    liveCssFilter: 'contrast(1.05) saturate(1.08)',
    idealHeightRange: [0.24, 0.62],
    defaultIntensity: 82,
  },
  portrait: {
    id: 'portrait',
    name: 'Auto & Portrait',
    shortName: 'Portrait',
    tagline: 'Multi-Face Rule of Thirds & Natural Crisp',
    description:
      'Deteksi satu hingga banyak wajah otomatis dengan panduan garis mata 1/3 atas, cegah wajah terpotong tepi, & warna kulit natural.',
    shootingTip: 'Sejajarkan mata subjek dengan lingkaran target di sepertiga atas.',
    autoEditSummary: 'Balanced S-Curve, natural skin tone, & soft background vignette',
    accentColor: '#34d399',
    badgeGradient: 'from-emerald-400 to-teal-500',
    cardGradient: 'from-emerald-950/90 via-zinc-900 to-zinc-950',
    liveCssFilter: 'contrast(1.04) saturate(1.06)',
    idealHeightRange: [0.24, 0.56],
    defaultIntensity: 75,
  },
  food: {
    id: 'food',
    name: 'Food & Kuliner',
    shortName: 'Food',
    tagline: 'Appetizing Warmth & Sharp Texture',
    description:
      'Kenali piring, minuman, dan hidangan. Pandu jarak & sudut agar detail makanan penuh dan menggugah selera.',
    shootingTip: 'Ambil dari sudut 45° atau atas, dekatkan sampai hidangan mengisi frame.',
    autoEditSummary: 'Warm golden tone, selective food vibrance, & micro-clarity',
    accentColor: '#fb923c',
    badgeGradient: 'from-orange-400 to-amber-500',
    cardGradient: 'from-orange-950/90 via-zinc-900 to-zinc-950',
    liveCssFilter: 'contrast(1.08) saturate(1.22) sepia(0.12) brightness(1.03)',
    idealHeightRange: [0.34, 0.72],
    defaultIntensity: 85,
  },
  silhouette: {
    id: 'silhouette',
    name: 'Cinematic Silhouette',
    shortName: 'Silhouette',
    tagline: 'Dramatic Backlight & Deep Blacks',
    description:
      'Deteksi sumber cahaya terang di belakang subjek untuk menciptakan siluet tegas bergaya film.',
    shootingTip: 'Posisikan subjek tepat di depan jendela, matahari sore, atau latar terang.',
    autoEditSummary: 'AI Subject Mask crushed silhouette, golden rim glow, & sky contrast',
    accentColor: '#f59e0b',
    badgeGradient: 'from-amber-400 to-rose-500',
    cardGradient: 'from-amber-950/90 via-rose-950/50 to-zinc-950',
    liveCssFilter: 'contrast(1.38) brightness(0.84) saturate(1.18)',
    idealHeightRange: [0.28, 0.68],
    defaultIntensity: 90,
  },
  light_rays: {
    id: 'light_rays',
    name: 'Dramatic Light Rays',
    shortName: 'Light Rays',
    tagline: 'High-Contrast Chiaroscuro & Sunbeams',
    description:
      'Analisis titik cahaya kontras untuk efek sinar volumetrik (god rays) dan bayangan sinematik mendalam.',
    shootingTip: 'Biarkan sumber cahaya berada di sudut atas agar pancaran sinar terlihat dramatis.',
    autoEditSummary: 'Volumetric light rays from brightest source, chiaroscuro contrast & halation',
    accentColor: '#38bdf8',
    badgeGradient: 'from-sky-400 to-amber-400',
    cardGradient: 'from-sky-950/90 via-zinc-900 to-amber-950/40',
    liveCssFilter: 'contrast(1.28) brightness(0.94) saturate(1.12)',
    idealHeightRange: [0.24, 0.62],
    defaultIntensity: 88,
  },
};

export const SCENE_LIST: ScenePreset[] = [
  SCENE_PRESETS.auto,
  SCENE_PRESETS.portrait,
  SCENE_PRESETS.food,
  SCENE_PRESETS.silhouette,
  SCENE_PRESETS.light_rays,
];
