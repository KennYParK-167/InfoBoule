import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "../../src/worker/lib/password";
import { createBenchmarkJpeg, inspectJpeg, reencodeJpeg } from "../../src/worker/lib/jpeg";

describe("Argon2id", () => {
  it("produit un hash PHC vérifiable et refuse un mauvais mot de passe", async () => {
    const hash = await hashPassword("un mot de passe solide 2027");
    expect(hash.startsWith("$argon2id$v=19$m=19456,t=2,p=1$")).toBe(true);
    expect(await verifyPassword("un mot de passe solide 2027", hash)).toBe(true);
    expect(await verifyPassword("un autre mot de passe", hash)).toBe(false);
  }, 30_000);

  it("utilise un sel aléatoire (deux hachages diffèrent)", async () => {
    const a = await hashPassword("même mot de passe");
    const b = await hashPassword("même mot de passe");
    expect(a).not.toBe(b);
  }, 30_000);
});

describe("Inspection et réencodage JPEG", () => {
  it("refuse les fichiers qui ne sont pas de vrais JPEG", () => {
    expect(inspectJpeg(new Uint8Array([]))).toBeNull();
    expect(inspectJpeg(new TextEncoder().encode("<html>pas une image</html>"))).toBeNull();
    // PNG minimal : signature correcte mais pas JPEG.
    expect(inspectJpeg(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBeNull();
    // En-tête JPEG tronqué (SOI seulement).
    expect(inspectJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBeNull();
  });

  it("lit les dimensions d'un JPEG valide et le réencode en JPEG valide", async () => {
    const original = await createBenchmarkJpeg(64, 48);
    expect(inspectJpeg(original)).toEqual({ width: 64, height: 48 });
    const reencoded = await reencodeJpeg(original);
    expect(reencoded.width).toBe(64);
    expect(reencoded.height).toBe(48);
    expect(inspectJpeg(reencoded.bytes)).toEqual({ width: 64, height: 48 });
    // Le réencodage supprime les données ajoutées après EOI.
    const trailing = new Uint8Array(original.length + 32);
    trailing.set(original);
    trailing.set(new TextEncoder().encode("charge-cachee-apres-eoi-01234567"), original.length);
    const cleaned = await reencodeJpeg(trailing);
    expect(cleaned.bytes.length).toBeLessThan(trailing.length + 200);
    const roundTrip = inspectJpeg(cleaned.bytes);
    expect(roundTrip).toEqual({ width: 64, height: 48 });
  }, 30_000);
});
