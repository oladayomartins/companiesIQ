import { lensWeights, type LensKey } from "@/lib/lens";
import type { FitModel } from "@/components/marketing/FitDemo";

// The question each score answers, limited to what the register can answer: the
// report's own questions also name things it says it could not check.
const SHOWN: [LensKey, string, string][] = [
  ["digital", "Web & marketing", "Is this a live company in a growing market, and how visible is it online?"],
  ["accountancy", "Accountancy", "What does this company have to file, and how soon?"],
  ["insurance", "Insurance", "What trade is it in, and is there enough on file to size the risk?"],
  ["banking", "Lending", "How long has it traded, and is anything already secured against it?"],
  ["legal", "Legal", "Does it file on time, and are its owners properly disclosed?"],
];

export const FIT_MODELS: FitModel[] = SHOWN.map(([key, label, question]) => ({ key, label, question, weights: lensWeights(key) }));
