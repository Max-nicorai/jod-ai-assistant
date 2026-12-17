/**
 * A question's class details in one line: "Curious (7–10 yrs) · 25 students · 30 min · Skill-building",
 * or "" when none were given. `levels`: JOD's age levels (useGetLevelsQuery), for the level's full name.
 */
export function detailsLine(details, levels) {
  const { age, classSize, minutes, goal } = details || {};
  const levelLabel = levels.find((l) => l.id === age)?.label || age;
  return [levelLabel, classSize && `${classSize} students`, minutes && `${minutes} min`, goal].filter(Boolean).join(" · ");
}
