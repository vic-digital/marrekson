export interface Look { color: string; style: string[]; highlight_color: string }
export interface TypeSetting extends Look { type: string; folder: string; label: string; plural: string }
export interface CodexSettings { types: TypeSetting[]; roles: Record<string, Look> }
export const SETTINGS_PATH: string;
export const DEFAULT_TYPES: TypeSetting[];
export const ROLE_IDS: string[];
export const DEFAULT_ROLES: Record<string, Look>;
export function typeSlug(s: unknown): string;
export function normalizeSettings(data: unknown): CodexSettings;
export function settingsData(s: CodexSettings): Record<string, unknown>;
export const SETTINGS_NOTE: string;
