// The browser's copy of "what do you sell". It lets signed-out visitors use
// the scoring, and it wins over the account's saved choice until changed.
import { PROFILE_BY_KEY } from "@/lib/lens";

const LS_PROFILE = "ciq.profile";
const LS_OTHER = "ciq.profile.other";

export function readLensChoice(): { profile: string | null; other: string | null } {
  try {
    const v = localStorage.getItem(LS_PROFILE);
    return { profile: v && PROFILE_BY_KEY[v] ? v : null, other: localStorage.getItem(LS_OTHER) };
  } catch {
    return { profile: null, other: null }; // private mode
  }
}

export function rememberLensChoice(profile: string, other?: string) {
  try {
    localStorage.setItem(LS_PROFILE, profile);
    if (other != null) localStorage.setItem(LS_OTHER, other);
  } catch {
    /* private mode — the choice just doesn't persist */
  }
}
