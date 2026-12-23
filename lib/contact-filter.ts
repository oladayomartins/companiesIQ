// The contactable filter's words, shared by the search screen and the API.
export type ContactKindFilter = "any" | "email" | "phone" | "website";

export const CONTACT_FILTERS: { value: ContactKindFilter; label: string }[] = [
  { value: "any", label: "Email, phone or website" },
  { value: "email", label: "Verified email" },
  { value: "phone", label: "Verified phone" },
  { value: "website", label: "Verified website" },
];

export const readContactFilter = (v: string | null | undefined): ContactKindFilter | undefined => CONTACT_FILTERS.find((c) => c.value === v)?.value;

/** What we hold for a company: that it exists, never the detail itself. */
export interface OnFile {
  email: boolean;
  phone: boolean;
  website: boolean;
  /** When our own search failed to find a website; null if it found one. */
  noWebsiteOn: string | null;
}

/** "Email and phone on file". Null when there is nothing. */
export function onFileLabel(c: OnFile | null | undefined): string | null {
  const have = [c?.email && "email", c?.phone && "phone", c?.website && "website"].filter(Boolean) as string[];
  if (!have.length) return null;
  const words = have.length > 1 ? `${have.slice(0, -1).join(", ")} and ${have[have.length - 1]}` : have[0];
  return `${words[0].toUpperCase()}${words.slice(1)} on file`;
}
