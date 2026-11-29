/** Tiny byte strings that carry the real file signatures, for tests of photo handling. */
const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));

export const jpeg = (extra = 16) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, ...ascii("JFIF"), 0, ...new Array(extra).fill(1)]);
export const webp = (extra = 16) =>
  new Uint8Array([...ascii("RIFF"), 40, 0, 0, 0, ...ascii("WEBP"), ...ascii("VP8 "), ...new Array(extra).fill(1)]);
export const heic = () => new Uint8Array([0, 0, 0, 24, ...ascii("ftypheic"), 0, 0, 0, 0, ...ascii("mif1heic")]);
export const png = () => new Uint8Array([0x89, ...ascii("PNG"), 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
