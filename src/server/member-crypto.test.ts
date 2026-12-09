import { describe, expect, it } from "vitest";
import {
  decryptEmail,
  emailLookupHash,
  encryptEmail,
  optOutToken,
  photoUrlSignature,
  verifyOptOutToken,
  verifyPhotoUrlSignature,
  type EmailKeys,
} from "./member-crypto";

const keys: EmailKeys = { encryptionKey: Buffer.alloc(32, 1), lookupKey: Buffer.alloc(32, 2) };
const otherKeys: EmailKeys = { encryptionKey: Buffer.alloc(32, 3), lookupKey: Buffer.alloc(32, 4) };

describe("encrypting a member's email", () => {
  it("round-trips and never contains the plaintext", () => {
    const sealed = encryptEmail(keys, "ada@example.com");

    expect(sealed).not.toContain("ada");
    expect(decryptEmail(keys, sealed)).toBe("ada@example.com");
  });

  it("produces a different ciphertext each time for the same address", () => {
    expect(encryptEmail(keys, "ada@example.com")).not.toBe(encryptEmail(keys, "ada@example.com"));
  });

  it("refuses to decrypt with the wrong key or a tampered value", () => {
    const sealed = encryptEmail(keys, "ada@example.com");
    const changedCharacter = sealed.at(-2)!;
    const replacement = changedCharacter === "A" ? "B" : "A";
    const tampered = sealed.slice(0, -2) + replacement + sealed.slice(-1);

    expect(() => decryptEmail(otherKeys, sealed)).toThrow();
    expect(() => decryptEmail(keys, tampered)).toThrow();
  });
});

describe("the email lookup hash", () => {
  it("is stable for an address, ignoring case, and keyed", () => {
    expect(emailLookupHash(keys, "ada@example.com")).toBe(emailLookupHash(keys, " Ada@Example.com "));
    expect(emailLookupHash(keys, "ada@example.com")).not.toBe(emailLookupHash(keys, "bob@example.com"));
    expect(emailLookupHash(keys, "ada@example.com")).not.toBe(emailLookupHash(otherKeys, "ada@example.com"));
  });

  it("does not contain the address", () => {
    expect(emailLookupHash(keys, "ada@example.com")).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("opt-out tokens", () => {
  const memberId = "6f0c3c53-2f5f-4c7e-9a38-0b1f4f7f5a11";

  it("verify for the member and kind they were made for, and only those", () => {
    const token = optOutToken(keys, "stop-emails", memberId);

    expect(verifyOptOutToken(keys, "stop-emails", memberId, token)).toBe(true);
    expect(verifyOptOutToken(keys, "remove-me", memberId, token)).toBe(false);
    expect(verifyOptOutToken(keys, "stop-emails", "6f0c3c53-2f5f-4c7e-9a38-0b1f4f7f5a12", token)).toBe(false);
    expect(verifyOptOutToken(otherKeys, "stop-emails", memberId, token)).toBe(false);
  });

  it("are the same every time, so any email's links keep working", () => {
    expect(optOutToken(keys, "remove-me", memberId)).toBe(optOutToken(keys, "remove-me", memberId));
  });

  it("reject garbage without throwing", () => {
    expect(verifyOptOutToken(keys, "stop-emails", memberId, "")).toBe(false);
    expect(verifyOptOutToken(keys, "stop-emails", memberId, "not-a-token")).toBe(false);
  });
});

describe("signing gift photo URLs", () => {
  const game = "6f1d1a52-4f0e-4bb7-9f3e-0f6a5f3f1c11";
  const expires = 1_800_000_000_000;

  it("verifies a signature made for the same game, gift and expiry", () => {
    const sig = photoUrlSignature(keys, game, 7, expires);
    expect(verifyPhotoUrlSignature(keys, game, 7, expires, sig)).toBe(true);
  });

  it("rejects a signature moved to another game, gift or expiry", () => {
    const sig = photoUrlSignature(keys, game, 7, expires);
    expect(verifyPhotoUrlSignature(keys, "7f1d1a52-4f0e-4bb7-9f3e-0f6a5f3f1c11", 7, expires, sig)).toBe(false);
    expect(verifyPhotoUrlSignature(keys, game, 8, expires, sig)).toBe(false);
    expect(verifyPhotoUrlSignature(keys, game, 7, expires + 1, sig)).toBe(false);
  });

  it("rejects a signature made with another key, a malformed one and an empty one", () => {
    expect(verifyPhotoUrlSignature(otherKeys, game, 7, expires, photoUrlSignature(keys, game, 7, expires))).toBe(false);
    expect(verifyPhotoUrlSignature(keys, game, 7, expires, "not-a-signature")).toBe(false);
    expect(verifyPhotoUrlSignature(keys, game, 7, expires, "")).toBe(false);
  });

  it("cannot be confused with an opt-out token for the same text", () => {
    expect(photoUrlSignature(keys, game, 7, expires)).not.toBe(optOutToken(keys, "stop-emails", game));
  });
});
