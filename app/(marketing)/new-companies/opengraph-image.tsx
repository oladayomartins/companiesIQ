import { renderOg, OG_SIZE, OG_CONTENT_TYPE } from "@/lib/og-template";

export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;
export const alt = "Newly registered UK companies — CompaniesIQ";
export const runtime = "nodejs";

export default function Image() {
  return renderOg({
    eyebrow: "New UK companies",
    title: "Newly registered UK companies.",
    sub: "See who has just started up, by trade and town.",
  });
}
