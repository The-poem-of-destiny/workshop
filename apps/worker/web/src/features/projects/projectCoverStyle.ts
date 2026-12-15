import type { CSSProperties } from "react";
import type { ProjectSummary } from "../../api";

export function projectCoverStyle(project: ProjectSummary): CSSProperties {
  return {
    objectFit: "cover",
    objectPosition: `${project.coverPositionX ?? 50}% ${project.coverPositionY ?? 50}%`,
    transform: `scale(${Math.max(1, project.coverZoom ?? 1)})`,
  };
}
