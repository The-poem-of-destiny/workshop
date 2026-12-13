import { BookOpen, Compass, Cpu, ScrollText, Sparkles, UserRound, Wand2 } from "lucide-react";

export function ProjectTypeIcon({ type, className }: { type: string | null | undefined; className?: string }) {
  const props = { className, "aria-hidden": true as const };
  switch (type) {
    case "角色":
      return <UserRound {...props} />;
    case "世界与事件":
      return <Sparkles {...props} />;
    case "系统核心":
      return <Cpu {...props} />;
    case "玩法机制":
      return <ScrollText {...props} />;
    case "美化与优化":
      return <Wand2 {...props} />;
    case "开局设定":
      return <Compass {...props} />;
    default:
      return <BookOpen {...props} />;
  }
}
