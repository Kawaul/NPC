import { notFound, redirect } from "next/navigation";
import { SubmissionView } from "@/components/SubmissionView";
import { getSessionUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function SubmissionPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();

  return <SubmissionView id={id} />;
}
