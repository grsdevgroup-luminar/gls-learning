import { InPersonTraining } from "@/components/shared/in-person-training";
import { ApprovalGate } from "../_components/approval-gate";

export default function InstructorInPersonPage() {
  return (
    <ApprovalGate>
      <InPersonTraining />
    </ApprovalGate>
  );
}
