import heroSanctuaryImg from "../../assets/images/bhakti_hero_sanctuary_1797876282712.webp";
import krishnaFluteImg from "../../assets/images/bhakti_krishna_flute_1797876281904.webp";
import morningAartiImg from "../../assets/images/bhakti_morning_aarti_1797876282881.webp";
import shivMeditationImg from "../../assets/images/bhakti_shiv_meditation_1797876283468.webp";
import kirtanSanctuaryImg from "../../assets/images/bhakti_kirtan_sanctuary_1797876283168.webp";

export const BHAKTI_ASSETS = {
  heroSanctuary: heroSanctuaryImg,
  krishnaFlute: krishnaFluteImg,
  morningAarti: morningAartiImg,
  shivMeditation: shivMeditationImg,
  kirtanSanctuary: kirtanSanctuaryImg,
};

export function getExperienceCover(slug: string, fallbackCover?: string): string {
  switch (slug) {
    case "morning-bhakti":
    case "evening-aarti":
    case "diwali":
      return morningAartiImg;
    case "krishna-bhakti-radio":
    case "janmashtami":
      return krishnaFluteImg;
    case "shiv-dhun":
    case "mahashivratri":
    case "peaceful-meditation":
      return shivMeditationImg;
    case "live-kirtan-collection":
    case "ram-naam-jaap":
    case "hanuman-chalisa":
    case "ram-navami":
    case "navratri":
      return kirtanSanctuaryImg;
    default:
      return fallbackCover || heroSanctuaryImg;
  }
}
