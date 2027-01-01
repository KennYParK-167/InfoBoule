import { describe, expect, it } from "vitest";
import {
  MEDIA_ACCEPTED_MIME_TYPES,
  MEDIA_MAX_BYTES,
  validateMediaFile,
} from "../../src/shared/media";

describe("Validation client des médias", () => {
  it("accepte les formats et tailles autorisés", () => {
    for (const type of MEDIA_ACCEPTED_MIME_TYPES) {
      expect(validateMediaFile({ name: "image", size: 1024, type })).toBeNull();
    }
    expect(validateMediaFile({ name: "max", size: MEDIA_MAX_BYTES, type: "image/png" })).toBeNull();
  });

  it("refuse les fichiers vides, trop volumineux ou de mauvais format", () => {
    expect(validateMediaFile({ name: "vide", size: 0, type: "image/png" })).toContain("vide");
    expect(
      validateMediaFile({ name: "enorme", size: MEDIA_MAX_BYTES + 1, type: "image/png" }),
    ).toContain("5 Mo");
    expect(validateMediaFile({ name: "gif", size: 100, type: "image/gif" })).toContain("Format");
    expect(validateMediaFile({ name: "pdf", size: 100, type: "application/pdf" })).toContain(
      "Format",
    );
  });

  it("laisse le serveur juger un fichier sans type MIME déclaré", () => {
    expect(validateMediaFile({ name: "inconnu", size: 100, type: "" })).toBeNull();
  });
});
