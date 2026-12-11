import { SkillEditor } from "./editor";
import { useWs } from "./lib";

export default function NewSkillPage() {
  return <SkillEditor ws={useWs()} mode="new" />;
}
