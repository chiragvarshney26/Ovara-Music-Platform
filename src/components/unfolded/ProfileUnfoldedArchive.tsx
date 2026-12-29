import { useEffect, useState } from "react";
import { useLibrary } from "../../context/LibraryContext";
import { OvaraUnfoldedBanner } from "./OvaraUnfoldedBanner";

export function ProfileUnfoldedArchive() {
  const { availableUnfoldedYears, unfoldedRecaps, activeUnfoldedYear } = useLibrary();

  const yearsWithData = availableUnfoldedYears.filter(
    (yr) => (unfoldedRecaps[yr]?.currentMeaningfulPlays ?? 0) > 0
  );

  const [selectedYear, setSelectedYear] = useState<number>(
    yearsWithData[0] ?? activeUnfoldedYear
  );

  useEffect(() => {
    if (yearsWithData.length > 0 && !yearsWithData.includes(selectedYear)) {
      setSelectedYear(yearsWithData[0]);
    }
  }, [selectedYear, yearsWithData]);

  return (
    <OvaraUnfoldedBanner
      year={yearsWithData.length > 0 ? selectedYear : activeUnfoldedYear}
      yearTabs={yearsWithData.length > 1 ? yearsWithData : undefined}
      onSelectYear={setSelectedYear}
    />
  );
}
