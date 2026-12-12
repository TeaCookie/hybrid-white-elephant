import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FakeEmailSender, readOutbox } from "./fake-email";
import { FakePhotoStorage } from "./fake-photo-storage";

describe("FakeEmailSender", () => {
  it("records every message sent, in order", async () => {
    const email = new FakeEmailSender();

    await email.send({ to: "a@example.com", subject: "One", text: "first" });
    await email.send({ to: "b@example.com", subject: "Two", text: "second" });

    expect(email.sent.map((m) => m.to)).toEqual(["a@example.com", "b@example.com"]);
  });

  it("also appends each message to an outbox file when given one, so another process can read it", async () => {
    const outbox = join(mkdtempSync(join(tmpdir(), "hwe-outbox-")), "outbox.jsonl");
    const email = new FakeEmailSender({ outboxFile: outbox });

    await email.send({ to: "a@example.com", subject: "One", text: "first" });
    await email.send({ to: "b@example.com", subject: "Two", text: "second\nline" });

    expect(readOutbox(outbox).map((m) => m.to)).toEqual(["a@example.com", "b@example.com"]);
    expect(readOutbox(outbox)[1]?.text).toBe("second\nline");
  });

  it("can be cleared between tests", async () => {
    const email = new FakeEmailSender();
    await email.send({ to: "a@example.com", subject: "One", text: "first" });

    email.reset();

    expect(email.sent).toEqual([]);
  });
});

describe("FakePhotoStorage", () => {
  it("returns the bytes that were stored under a key", async () => {
    const photos = new FakePhotoStorage();
    const bytes = new Uint8Array([1, 2, 3]);

    await photos.put("games/1/gift-1.jpg", bytes, "image/jpeg");

    expect(await photos.get("games/1/gift-1.jpg")).toEqual(bytes);
  });

  it("returns null for a key that was never stored", async () => {
    const photos = new FakePhotoStorage();

    expect(await photos.get("missing")).toBeNull();
  });

  it("forgets a deleted key", async () => {
    const photos = new FakePhotoStorage();
    await photos.put("k", new Uint8Array([9]), "image/jpeg");

    await photos.delete("k");

    expect(await photos.get("k")).toBeNull();
  });
});

describe("FakePhotoStorage keys", () => {
  it("lists what is stored and forgets what is deleted", async () => {
    const photos = new FakePhotoStorage();
    await photos.put("a", new Uint8Array([1]), "image/jpeg");
    await photos.put("b", new Uint8Array([2]), "image/jpeg");
    await photos.delete("a");

    expect(photos.keys()).toEqual(["b"]);
  });

  it("deletes every photo of one game and no other", async () => {
    const photos = new FakePhotoStorage();
    await photos.put("games/1/a.jpg", new Uint8Array([1]), "image/jpeg");
    await photos.put("games/1/b.jpg", new Uint8Array([2]), "image/jpeg");
    await photos.put("games/12/c.jpg", new Uint8Array([3]), "image/jpeg");

    await photos.deleteGame("1");

    expect(photos.keys()).toEqual(["games/12/c.jpg"]);
  });
});
