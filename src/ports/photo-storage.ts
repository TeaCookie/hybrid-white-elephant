/** Private object storage for gift photos. Keys look like `games/<game id>/...`. The deployed adapter keeps them in Postgres; swap in object storage here if photos outgrow that. */
export interface PhotoStorage {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  delete(key: string): Promise<void>;
}
