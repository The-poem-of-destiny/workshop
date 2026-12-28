import { SKELETON_BAR_CLASS } from "../../components/ui/catalogue-styles";

const SKELETON_SLOTS = ["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8"] as const;

export function CatalogueSkeletonCards({
  layout,
  compact = false,
  count,
}: {
  layout: "cards" | "list";
  compact?: boolean;
  count: number;
}) {
  const slots = SKELETON_SLOTS.slice(0, count);
  return (
    <>
      {slots.map((slot) =>
        compact ? (
          layout === "list" ? (
            <div
              key={`sk-compact-list-${slot}`}
              className="pointer-events-none select-none rounded-[10px] border border-border bg-surface px-3.5 py-2.5 shadow-[0_3px_10px_rgba(0,0,0,0.14)]"
              aria-hidden="true"
            >
              <div className="flex items-center gap-2.5">
                <span className={`${SKELETON_BAR_CLASS} h-5 w-16`} />
                <span className={`${SKELETON_BAR_CLASS} h-4.5 max-w-[260px] flex-1`} />
                <span className={`${SKELETON_BAR_CLASS} ml-auto h-3.25 w-22 max-sm:hidden`} />
                <span className={`${SKELETON_BAR_CLASS} h-3.25 w-16 max-sm:hidden`} />
              </div>
            </div>
          ) : (
            <div
              key={`sk-compact-card-${slot}`}
              className="pointer-events-none flex min-w-0 select-none flex-col rounded-xl border border-white/8 bg-[#1c1f27] shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_10px_24px_rgba(0,0,0,0.26)]"
              aria-hidden="true"
            >
              <div className="shrink-0">
                <div
                  className={`${SKELETON_BAR_CLASS} aspect-video w-full rounded-t-[10px] rounded-b-none max-sm:aspect-[4/3]`}
                />
              </div>
              <div className="flex flex-col gap-2 px-2.5 py-2">
                <span className={`${SKELETON_BAR_CLASS} h-4.5 w-[72%]`} />
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <span className={`${SKELETON_BAR_CLASS} h-5 w-14`} />
                  <span className={`${SKELETON_BAR_CLASS} h-3.5 w-16`} />
                </div>
              </div>
            </div>
          )
        ) : layout === "list" ? (
          <div
            key={`sk-list-${slot}`}
            className="pointer-events-none grid min-w-0 select-none grid-cols-[260px_minmax(0,1fr)] items-start gap-x-5 gap-y-2 rounded-[10px] border border-border bg-surface px-4 py-3.5 shadow-[0_4px_14px_rgba(0,0,0,0.16)] max-[960px]:grid-cols-[204px_minmax(0,1fr)] max-[960px]:gap-x-4 max-[960px]:px-3.5 max-[960px]:py-3 max-sm:grid-cols-[124px_minmax(0,1fr)] max-sm:gap-x-3 max-sm:gap-y-2.5 max-sm:p-3"
            aria-hidden="true"
          >
            <div className="w-full min-w-0 sm:row-span-3 sm:self-center max-sm:self-start">
              <div className={`${SKELETON_BAR_CLASS} aspect-video w-full rounded-lg max-sm:aspect-[4/3]`} />
            </div>
            <div className="col-start-2 row-start-1 flex min-w-0 flex-col gap-2">
              <span className={`${SKELETON_BAR_CLASS} h-4.5 w-[72%]`} />
              <div className="flex min-w-0 items-center gap-2">
                <span className={`${SKELETON_BAR_CLASS} size-4.5 rounded-full`} />
                <span className={`${SKELETON_BAR_CLASS} h-3.25 w-22`} />
              </div>
              <div className="flex min-w-0 items-center gap-2">
                <span className={`${SKELETON_BAR_CLASS} h-5 w-14`} />
                <span className={`${SKELETON_BAR_CLASS} h-5 w-11`} />
                <span className={`${SKELETON_BAR_CLASS} h-5 w-11`} />
              </div>
            </div>
            <div className="col-start-2 flex flex-col gap-1.5 max-sm:col-span-2 max-sm:col-start-1">
              <span className={`${SKELETON_BAR_CLASS} h-3 w-full`} />
              <span className={`${SKELETON_BAR_CLASS} h-3 w-[68%]`} />
            </div>
            <div className="col-start-2 w-full max-sm:col-span-2 max-sm:col-start-1">
              <div className="flex min-w-0 items-center gap-2">
                <span className={`${SKELETON_BAR_CLASS} h-3.25 w-16`} />
                <span className={`${SKELETON_BAR_CLASS} h-3.5 w-9`} />
                <span className={`${SKELETON_BAR_CLASS} h-3.5 w-9`} />
                <span className={`${SKELETON_BAR_CLASS} h-3.5 w-9`} />
              </div>
            </div>
          </div>
        ) : (
          <div
            key={`sk-card-${slot}`}
            className="pointer-events-none @container/card flex min-w-0 select-none flex-col rounded-xl border border-white/8 bg-[#1c1f27] shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_10px_24px_rgba(0,0,0,0.26)]"
            aria-hidden="true"
          >
            <div className="shrink-0">
              <div
                className={`${SKELETON_BAR_CLASS} aspect-video w-full rounded-t-[10px] rounded-b-none @max-[245px]/card:aspect-[4/3]`}
              />
            </div>
            <div className="flex flex-1 flex-col gap-2 px-3.5 pt-3 pb-2.5">
              <span className={`${SKELETON_BAR_CLASS} h-4.5 w-[72%]`} />
              <div className="flex min-w-0 items-center justify-between gap-2">
                <span className={`${SKELETON_BAR_CLASS} h-3.25 w-22`} />
                <span className={`${SKELETON_BAR_CLASS} h-3.25 w-16`} />
              </div>
              <span className={`${SKELETON_BAR_CLASS} h-3 w-full`} />
              <span className={`${SKELETON_BAR_CLASS} h-3 w-[68%]`} />
              <div className="flex min-w-0 items-center gap-2 pt-1">
                <span className={`${SKELETON_BAR_CLASS} h-5 w-14`} />
                <span className={`${SKELETON_BAR_CLASS} h-5 w-11`} />
                <span className={`${SKELETON_BAR_CLASS} h-5 w-11`} />
              </div>
            </div>
            <div className="shrink-0 border-t border-white/[0.055] px-3.5 pt-2 pb-2.75">
              <div className="flex min-w-0 items-center justify-between gap-2">
                <span className={`${SKELETON_BAR_CLASS} h-3.25 w-22`} />
                <span className={`${SKELETON_BAR_CLASS} h-3.25 w-16`} />
              </div>
            </div>
          </div>
        ),
      )}
    </>
  );
}
