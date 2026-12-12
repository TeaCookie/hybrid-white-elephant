import type { PhotoStorage } from "@/ports/photo-storage";

/** In-memory PhotoStorage for tests. */
export class FakePhotoStorage implements PhotoStorage {
  private objects = new Map<string, { bytes: Uint8Array; contentType: string }>();

  async put(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
    this.objects.set(key, { bytes, contentType });
  }

  async get(key: string): Promise<Uint8Array | null> {
    return this.objects.get(key)?.bytes ?? null;
  }

  /** Every key currently stored, so tests can check that nothing was left behind. */
  keys(): string[] {
    return [...this.objects.keys()];
  }

  /** Forgets everything, between tests. */
  reset(): void {
    this.objects.clear();
  }

  async delete(key: string): Promise<void> {
    this.objects.delete(key);
  }

  async deleteGame(gameId: string): Promise<void> {
    for (const key of this.keys()) if (key.startsWith(`games/${gameId}/`)) this.objects.delete(key);
  }
}
