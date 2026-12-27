import type { Metadata } from "next";
import BlogAdminClient from "./page-client";

export const metadata: Metadata = { title: "Blog" };

export default function BlogAdminPage() {
  return <BlogAdminClient />;
}
