import { redirect } from "next/navigation";
import type { AuthUserDto } from "@grslearning/shared";
import { serverApiOptional } from "@/lib/api/server";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await serverApiOptional<AuthUserDto>("/auth/me");
  if (user?.instructorStatus === "PENDING" || user?.instructorStatus === "REJECTED") {
    redirect("/instructor");
  }
  if (user?.deliveryPartnerStatus === "PENDING" || user?.deliveryPartnerStatus === "REJECTED") {
    redirect("/delivery-partner");
  }
  return children;
}
