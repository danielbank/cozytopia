/** Where the page sends people to read about what Cozytopia is built with. */
export const OPENUI_URL = "https://www.openui.com";
export const OPENUI_REPO_URL = "https://github.com/thesysdev/openui";
export const THESYS_URL = "https://www.thesys.dev";

/** The people behind the CC0 recordings the Beds and Instruments are cut from (the README's Sound credits lists each one). */
export const SOUND_CREDITS = [
  ["Joseph Sardin", "https://bigsoundbank.com"],
  ["yfjesse", "https://freesound.org/people/yfjesse/"],
  ["Versilian Studios", "https://github.com/sgossner/VSCO-2-CE"],
  ["Ivy Audio", "https://github.com/sgossner/VSCO-2-CE"],
  ["Karoryfer Samples", "https://karoryfer.com"],
] as const;

/** Recordings whose licence asks for a credit (CC BY): what, by whom, where, and the licence. */
export const SAMPLE_ATTRIBUTIONS = [
  {
    what: "Rhodes samples from jRhodes3d",
    who: "Jeff Learman",
    href: "https://github.com/sfzinstruments/jlearman.jRhodes3d",
    licence: "CC BY 4.0",
    licenceHref: "https://creativecommons.org/licenses/by/4.0/",
  },
] as const;

/** The code, for judges and anyone curious: the README has the full write-up. */
export const REPO_URL = "https://github.com/danielbank/cozytopia";

/** The one-minute demo video. Empty shows "Demo soon" on the Welcome pad instead of a link. */
export const DEMO_VIDEO_URL = "https://youtu.be/EVsJCb1nWdA";
