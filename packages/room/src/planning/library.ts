/** The Planning session's OpenUI Lang library: the vocabulary in `primitives.ts`, rooted at `Turn`. */

import { createLibrary } from "@openuidev/lang-core";
import {
  Ask,
  AskText,
  Breakdown,
  Capture,
  CheckSteps,
  CheckToday,
  Deadline,
  Done,
  FocusBlock,
  Reference,
  Routine,
  Row,
  Step,
  System,
  Today,
  Turn,
  WeeklyReset,
} from "./primitives";

export const planningLibrary = createLibrary({
  components: [
    Turn,
    Ask,
    AskText,
    CheckToday,
    CheckSteps,
    Done,
    System,
    Today,
    Step,
    Deadline,
    Breakdown,
    FocusBlock,
    Routine,
    Reference,
    Row,
    Capture,
    WeeklyReset,
  ],
  root: "Turn",
});
