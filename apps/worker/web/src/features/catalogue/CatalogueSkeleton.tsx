const SKELETON_SLOTS = ["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8"] as const;

export function CatalogueSkeletonCards({ layout, count }: { layout: "cards" | "list"; count: number }) {
  const slots = SKELETON_SLOTS.slice(0, count);
  return (
    <>
      {slots.map((slot) =>
        layout === "list" ? (
          <div key={`sk-list-${slot}`} className="card project-card--list skeleton-card" aria-hidden="true">
            <div className="card-media">
              <div className="cover skeleton-shimmer" />
            </div>
            <div className="list-header">
              <div className="skeleton-row">
                <span className="skeleton-bar skeleton-bar--title" />
              </div>
              <div className="skeleton-row">
                <span className="skeleton-bar skeleton-bar--avatar" />
                <span className="skeleton-bar skeleton-bar--meta" />
              </div>
              <div className="skeleton-row">
                <span className="skeleton-bar skeleton-bar--badge" />
                <span className="skeleton-bar skeleton-bar--tag" />
                <span className="skeleton-bar skeleton-bar--tag" />
              </div>
            </div>
            <div className="list-note">
              <span className="skeleton-bar skeleton-bar--line" />
              <span className="skeleton-bar skeleton-bar--line-short" />
            </div>
            <div className="card-footer list-footer">
              <div className="skeleton-row">
                <span className="skeleton-bar skeleton-bar--meta-short" />
                <span className="skeleton-bar skeleton-bar--stat" />
                <span className="skeleton-bar skeleton-bar--stat" />
                <span className="skeleton-bar skeleton-bar--stat" />
              </div>
            </div>
          </div>
        ) : (
          <div key={`sk-card-${slot}`} className="card project-card--cards skeleton-card" aria-hidden="true">
            <div className="card-media">
              <div className="cover skeleton-shimmer" />
            </div>
            <div className="card-body">
              <span className="skeleton-bar skeleton-bar--title" />
              <div className="skeleton-row skeleton-row--between">
                <span className="skeleton-bar skeleton-bar--meta" />
                <span className="skeleton-bar skeleton-bar--meta-short" />
              </div>
              <span className="skeleton-bar skeleton-bar--line" />
              <span className="skeleton-bar skeleton-bar--line-short" />
              <div className="skeleton-row">
                <span className="skeleton-bar skeleton-bar--badge" />
                <span className="skeleton-bar skeleton-bar--tag" />
                <span className="skeleton-bar skeleton-bar--tag" />
              </div>
            </div>
            <div className="card-footer">
              <div className="skeleton-row skeleton-row--between">
                <span className="skeleton-bar skeleton-bar--meta" />
                <span className="skeleton-bar skeleton-bar--meta-short" />
              </div>
            </div>
          </div>
        ),
      )}
    </>
  );
}
