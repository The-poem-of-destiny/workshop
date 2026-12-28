import { type ComponentProps, type ReactNode, useState } from "react";

type AvatarProps = Pick<ComponentProps<"img">, "className" | "loading" | "decoding"> & {
  src: string | null | undefined;
  children: ReactNode;
};

function AvatarImage({ children, src, ...props }: AvatarProps) {
  const [failed, setFailed] = useState(false);
  if (failed || !src) return children;
  return <img {...props} src={src} alt="" onError={() => setFailed(true)} />;
}

// A failed image belongs to this URL only. Changing it starts with a fresh image and error handler.
export function Avatar(props: AvatarProps) {
  return <AvatarImage key={props.src} {...props} />;
}
