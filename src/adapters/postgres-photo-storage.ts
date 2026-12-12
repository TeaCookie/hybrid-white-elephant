import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { giftPhotos } from "@/db/schema";
import type { PhotoStorage } from "@/ports/photo-storage";

const KEY = /^games\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\//i;

/**
 * Private photo storage in Postgres. A key must begin `games/<game id>/`: that game owns the photo, and the photo
 * is deleted with it. Photos are a few hundred kilobytes each after the phone has resized them.
 */
export class PostgresPhotoStorage implements PhotoStorage {
  constructor(private readonly db: Db) {}

  async put(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
    const gameId = KEY.exec(key)?.[1];
    if (!gameId) throw new Error("photo key must start with games/<game id>/");
    await this.db
      .insert(giftPhotos)
      .values({ key, gameId, contentType, bytes })
      .onConflictDoUpdate({ target: giftPhotos.key, set: { contentType, bytes } });
  }

  async get(key: string): Promise<Uint8Array | null> {
    const [row] = await this.db.select({ bytes: giftPhotos.bytes }).from(giftPhotos).where(eq(giftPhotos.key, key));
    return row?.bytes ?? null;
  }

  async delete(key: string): Promise<void> {
    await this.db.delete(giftPhotos).where(eq(giftPhotos.key, key));
  }

  async deleteGame(gameId: string): Promise<void> {
    await this.db.delete(giftPhotos).where(eq(giftPhotos.gameId, gameId));
  }
}
