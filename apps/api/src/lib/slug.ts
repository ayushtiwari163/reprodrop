import { randomBytes } from "node:crypto";

export function slugify(value: string): string {
  return (
    value
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "workspace"
  );
}

export function uniqueSlug(value: string): string {
  return `${slugify(value)}-${randomBytes(3).toString("hex")}`;
}
