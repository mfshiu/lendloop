import { CookingPot, Drill, Hammer, Shovel, TentTree, Wrench } from "lucide-react";
import type { Category } from "../lib/board";

const icons = {
  "Power tools": Drill, Garden: Shovel, Kitchen: CookingPot, Camping: TentTree, "Hand tools": Hammer, Other: Wrench,
} satisfies Record<Category, typeof Wrench>;

export function ToolIcon({ category }: { category: Category }) {
  const Icon = icons[category];
  return <span className="tool-icon"><Icon size={22} strokeWidth={1.65} aria-hidden="true" /></span>;
}
