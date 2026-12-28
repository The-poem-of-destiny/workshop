// The gateway and Web must agree on exactly which standalone paths can be
// reloaded. Neither the pathname nor the HTML fallback confers read access.
export function parseWorkshopPagePath(pathname: string) {
  const match = /^\/(projects|collections)\/([A-Za-z0-9_-]{1,80})$/.exec(pathname);
  if (!match?.[2]) return null;
  return match[1] === "projects" ? { projectId: match[2] } : { collectionId: match[2] };
}
