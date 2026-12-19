import { type MouseEvent, useState } from "react";
import { type ProjectCardProps, TYPE_ACCENT_CLASS } from "./CardMetaParts";
import { CardMoreMenu } from "./CardMoreMenu";

export function useProjectCardPresentation(props: ProjectCardProps, compact = false) {
  const { project, onOpen, layout = "cards", installState = "notInstalled" } = props;
  const [failedCoverUrl, setFailedCoverUrl] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const open = (event: MouseEvent<HTMLElement>) => onOpen(project, event.currentTarget);
  const typeAccentClass = (project.projectType && TYPE_ACCENT_CLASS[project.projectType]) || "[--type-accent:#e8c37a]";

  return {
    layout,
    installState,
    open,
    typeAccentClass,
    menuOpen,
    hasCover: Boolean(project.coverUrl && project.coverUrl !== failedCoverUrl),
    onCoverError: () => setFailedCoverUrl(project.coverUrl),
    moreMenu: (
      <CardMoreMenu
        {...props}
        layout={compact && layout === "cards" ? "compact-card" : layout}
        installState={installState}
        installing={props.installing ?? false}
        subscribed={props.subscribed ?? false}
        subscribing={props.subscribing ?? false}
        canEdit={props.canEdit ?? false}
        canHide={props.canHide ?? false}
        onOpenChange={compact ? undefined : setMenuOpen}
      />
    ),
  };
}
