/** Hands a chosen video from the "new course" page to the edit page that
 *  replaces it once the draft is saved. A File can't go in the URL or in
 *  localStorage, so it waits in memory for that lesson's uploader to mount. */
const pending = new Map<string, File>();

const key = (courseId: string, lessonId: string) => `${courseId}:${lessonId}`;

export function handOffVideoFile(courseId: string, lessonId: string, file: File): void {
  pending.set(key(courseId, lessonId), file);
}

export function takeVideoFile(courseId: string | undefined, lessonId: string): File | null {
  if (!courseId) return null;
  const file = pending.get(key(courseId, lessonId)) ?? null;
  pending.delete(key(courseId, lessonId));
  return file;
}
