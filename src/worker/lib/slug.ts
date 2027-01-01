export const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Transforme un titre en slug ASCII : minuscules, tirets, sans accents. */
export function slugify(input: string, fallback = "element"): string {
  const slug = input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
  return slug || fallback;
}

/** Idem pour les ancres de titres Markdown (dédoublonné par l'appelant). */
export function slugifyHeading(input: string): string {
  return slugify(input, "section");
}
