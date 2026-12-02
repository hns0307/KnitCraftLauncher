export const SUPPORTED_JAVA_MAJORS = [8, 17, 21] as const;
export type SupportedJavaMajor = typeof SUPPORTED_JAVA_MAJORS[number];
export const LEGACY_JAVA_MAJOR = 8;

/** Matches the Java majors the launcher can register and use. */
export function isSupportedJavaMajor(major: number): major is SupportedJavaMajor {
  return SUPPORTED_JAVA_MAJORS.some(supported => supported === major);
}
