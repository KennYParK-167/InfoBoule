/** Limite d'upload d'un média (JPEG, PNG, WebP) partagée client/serveur. */
export const MEDIA_MAX_BYTES = 5 * 1024 * 1024;
export const MEDIA_ACCEPTED_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

/**
 * Validation rapide côté client avant l'envoi. Le serveur reste seul juge du
 * format réel (signature binaire) et de la taille ; ce contrôle évite surtout
 * d'envoyer inutilement un fichier manifestement invalide.
 */
export function validateMediaFile(file: { name?: string; size: number; type?: string }): string | null {
  if (!(file.size > 0)) return "Le fichier est vide.";
  if (file.size > MEDIA_MAX_BYTES) return "Le fichier dépasse la taille maximale de 5 Mo.";
  if (file.type && !(MEDIA_ACCEPTED_MIME_TYPES as readonly string[]).includes(file.type)) {
    return "Format non pris en charge. Utilisez une image JPEG, PNG ou WebP.";
  }
  return null;
}
